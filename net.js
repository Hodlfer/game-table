// Phone-to-phone links over WebRTC data channels.
//   Online start:  the matchmaking service passes one offer and one answer.
//   Offline start: the same two messages travel as QR codes.
window.Net = (() => {
  const cfg = window.TABLE_CONFIG;
  const CHUNK = 16 * 1024;
  const rand = (n, set = 'abcdefghjkmnpqrstuvwxyz23456789') =>
    [...crypto.getRandomValues(new Uint8Array(n))].map((b) => set[b % set.length]).join('');

  // Wraps a peer connection: JSON messages plus large binary transfers.
  class Link {
    constructor(pc) {
      this.pc = pc; this.queue = Promise.resolve(); this.closed = false; this.opened = false;
      this.seen = Date.now();
      pc.addEventListener('connectionstatechange', () => {
        if (['failed', 'closed'].includes(pc.connectionState)) this.close();
      });
      this.timer = setInterval(() => {
        if (!this.opened) return;
        if (Date.now() - this.seen > 20000) return this.close();
        this.send({ t: 'ping' });
      }, 5000);
    }
    attach(dc) {
      this.dc = dc; dc.binaryType = 'arraybuffer'; dc.bufferedAmountLowThreshold = 256 * 1024;
      const up = () => { if (!this.opened) { this.opened = true; this.seen = Date.now(); this.onopen?.(); } };
      dc.onopen = up; dc.onclose = () => this.close();
      dc.onmessage = (e) => {
        this.seen = Date.now();
        if (typeof e.data !== 'string') return this.onbinary?.(e.data);
        let m; try { m = JSON.parse(e.data); } catch { return; }
        if (!m || m.t === 'ping') return;
        if (m.t === 'part') {
          const p = (this.parts ??= {}); (p[m.id] ??= []).push(m.s);
          if (p[m.id].length < m.n) return;
          const whole = p[m.id].join(''); delete p[m.id];
          try { m = JSON.parse(whole); } catch { return; }
        }
        this.onmessage?.(m);
      };
      if (dc.readyState === 'open') queueMicrotask(up);
    }
    send(m) { return this.raw(JSON.stringify(m)); }
    raw(data) {
      return (this.queue = this.queue.then(async () => {
        const dc = this.dc;
        if (!dc || dc.readyState !== 'open') return;
        if (dc.bufferedAmount > 1024 * 1024) {
          await new Promise((r) => { dc.addEventListener('bufferedamountlow', r, { once: true }); dc.addEventListener('close', r, { once: true }); });
        }
        if (dc.readyState === 'open') dc.send(data);
      }).catch(() => {}));
    }
    // Views can outgrow one data-channel message, so big JSON goes as text parts.
    sendBig(m) {
      const s = JSON.stringify(m);
      if (s.length < CHUNK) return this.raw(s);
      const id = rand(6), n = Math.ceil(s.length / CHUNK);
      for (let i = 0; i < n; i++) this.send({ t: 'part', id, i, n, s: s.slice(i * CHUNK, (i + 1) * CHUNK) });
    }
    async sendBlob(blob) {
      for (let at = 0; at < blob.size && !this.closed; at += CHUNK) this.raw(await blob.slice(at, at + CHUNK).arrayBuffer());
      return this.queue;
    }
    close() {
      if (this.closed) return;
      this.closed = true; clearInterval(this.timer);
      try { this.pc.close(); } catch {}
      this.onclose?.();
    }
  }

  const gathered = (pc) => new Promise((res) => {
    if (pc.iceGatheringState === 'complete') return res();
    const t = setTimeout(res, 2500);
    pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } });
  });
  const newPc = (online) => new RTCPeerConnection({ iceServers: online ? cfg.iceServers : [] });

  async function makeOffer(online) {
    const pc = newPc(online), link = new Link(pc);
    link.attach(pc.createDataChannel('table'));
    await pc.setLocalDescription(await pc.createOffer());
    await gathered(pc);
    return { link, sdp: pc.localDescription.sdp };
  }
  async function makeAnswer(sdp, online) {
    const pc = newPc(online), link = new Link(pc);
    pc.ondatachannel = (e) => link.attach(e.channel);
    await pc.setRemoteDescription({ type: 'offer', sdp });
    await pc.setLocalDescription(await pc.createAnswer());
    await gathered(pc);
    return { link, sdp: pc.localDescription.sdp };
  }

  // ---- matchmaking (PeerJS server protocol, used only as a mailbox) ----
  class Mailbox {
    constructor(id, token) { this.id = id; this.token = token; this.dead = false; this.wait = 1000; this.connect(); }
    connect() {
      if (this.dead) return;
      const q = new URLSearchParams({ id: this.id, token: this.token, version: '1.5.4' });
      let ws; try { ws = new WebSocket(`${cfg.broker}&${q}`); } catch { return this.onstate?.('down'); }
      this.ws = ws;
      ws.onmessage = (e) => {
        let m; try { m = JSON.parse(e.data); } catch { return; }
        if (m.type === 'OPEN') { this.wait = 1000; this.up = true; this.onstate?.('up'); }
        else if (m.type === 'ID-TAKEN') this.onstate?.('taken');
        else if (m.src || m.type === 'EXPIRE') this.onmail?.(m);
      };
      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.up = false; clearInterval(this.beat);
        if (this.dead) return;
        this.onstate?.('down');
        this.retry = setTimeout(() => this.connect(), this.wait);
        this.wait = Math.min(this.wait * 2, 15000);
      };
      clearInterval(this.beat);
      this.beat = setInterval(() => ws.readyState === 1 && ws.send('{"type":"HEARTBEAT"}'), 5000);
    }
    post(type, dst, payload) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({ type, dst, payload })); }
    wake() { if (!this.dead && this.ws?.readyState > 1) { clearTimeout(this.retry); this.wait = 1000; this.connect(); } }
    close() { this.dead = true; clearTimeout(this.retry); clearInterval(this.beat); try { this.ws?.close(); } catch {} }
  }
  const roomId = (code) => `tablebox-${code}`;

  function hostRoom(code, token, { onlink, onstate }) {
    const box = new Mailbox(roomId(code), token);
    box.onstate = onstate;
    box.onmail = async (m) => {
      if (m.type !== 'OFFER' || typeof m.payload?.sdp !== 'string') return;
      try {
        const { link, sdp } = await makeAnswer(m.payload.sdp, true);
        onlink(link);
        box.post('ANSWER', m.src, { sdp });
        setTimeout(() => link.opened || link.close(), 20000);
      } catch (e) { console.warn('Bad offer', e); }
    };
    return box;
  }

  function joinRoom(code) {
    return new Promise((res, rej) => {
      const box = new Mailbox(`tablebox-g-${rand(16)}`, rand(12));
      let link;
      const stop = (err) => { clearTimeout(t); box.close(); if (err) { link?.close(); rej(new Error(err)); } };
      const t = setTimeout(() => stop(box.up
        ? 'The host did not answer. Check that both phones are on the same wifi and the host still has the game open.'
        : 'No internet connection for the join code. Ask the host to use "Join without internet".'), 15000);
      box.onstate = async (s) => {
        if (s !== 'up' || link) return;
        const o = await makeOffer(true);
        link = o.link;
        link.onopen = () => { stop(); res(link); };
        box.post('OFFER', roomId(code), { sdp: o.sdp });
      };
      box.onmail = (m) => {
        if (m.type === 'EXPIRE') stop('No game is open with that code. Check the code with the host.');
        if (m.type === 'ANSWER' && link && !link.pc.remoteDescription && typeof m.payload?.sdp === 'string')
          link.pc.setRemoteDescription({ type: 'answer', sdp: m.payload.sdp }).catch(() => stop('The phones could not agree on a connection. Try again.'));
      };
    });
  }

  // ---- QR-sized connection descriptions ----
  const b64 = (hex) => btoa(String.fromCharCode(...hex.split(':').map((x) => parseInt(x, 16)))).replace(/=+$/, '');
  const hex = (b) => [...atob(b)].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0').toUpperCase()).join(':');
  function shrink(sdp) {
    const pick = (re) => { const m = sdp.match(re); if (!m) throw new Error('This browser cannot connect without internet.'); return m[1]; };
    const cands = [...sdp.matchAll(/^a=candidate:\S+ 1 udp \d+ (\S+) (\d+) typ host/gim)].map((m) => `${m[1]}_${m[2]}`);
    if (!cands.length) throw new Error('This phone is not on a wifi network. Join the same wifi or hotspot first.');
    return [pick(/^a=ice-ufrag:(\S+)/m), pick(/^a=ice-pwd:(\S+)/m), b64(pick(/^a=fingerprint:sha-256 (\S+)/im)), cands.slice(0, 5).join(',')].join('~');
  }
  function grow(text, setup) {
    const [ufrag, pwd, fp, cands] = text.split('~');
    if (!cands || /[\r\n]/.test(text)) throw new Error('That code is not a join code.');
    return ['v=0', 'o=- 1 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE 0',
      'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
      `a=ice-ufrag:${ufrag}`, `a=ice-pwd:${pwd}`, `a=fingerprint:sha-256 ${hex(fp)}`, `a=setup:${setup}`,
      'a=mid:0', 'a=sctp-port:5000', 'a=max-message-size:262144',
      ...cands.split(',').map((c, i) => { const k = c.lastIndexOf('_'); return `a=candidate:${i + 1} 1 udp ${2113937151 - i} ${c.slice(0, k)} ${c.slice(k + 1)} typ host`; }),
      ''].join('\r\n');
  }
  async function offlineOffer() {
    const { link, sdp } = await makeOffer(false);
    return { link, code: shrink(sdp), accept: (ans) => link.pc.setRemoteDescription({ type: 'answer', sdp: grow(ans, 'active') }) };
  }
  async function offlineAnswer(code) {
    const { link, sdp } = await makeAnswer(grow(code, 'actpass'), false);
    return { link, code: shrink(sdp) };
  }

  return { rand, hostRoom, joinRoom, offlineOffer, offlineAnswer };
})();
