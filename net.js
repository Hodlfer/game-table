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
      const up = () => { if (!this.opened) { this.opened = true; this.seen = Date.now(); this.log?.end('connected'); this.onopen?.(); } };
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
      this.log?.end('failed');
      this.onclose?.();
    }
  }

  const gathered = (pc) => new Promise((res) => {
    if (pc.iceGatheringState === 'complete') return res();
    const t = setTimeout(res, 2500);
    pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } });
  });
  const newPc = (online) => new RTCPeerConnection({ iceServers: online ? cfg.iceServers : [] });

  async function makeOffer(online, log) {
    const pc = newPc(online), link = new Link(pc);
    link.log = log; log.watch(pc);
    link.attach(pc.createDataChannel('table'));
    await pc.setLocalDescription(await pc.createOffer());
    await gathered(pc);
    return { link, sdp: pc.localDescription.sdp };
  }
  async function makeAnswer(sdp, online, log) {
    const pc = newPc(online), link = new Link(pc);
    link.log = log; log.watch(pc);
    pc.ondatachannel = (e) => link.attach(e.channel);
    await pc.setRemoteDescription({ type: 'offer', sdp });
    await pc.setLocalDescription(await pc.createAnswer());
    await gathered(pc);
    return { link, sdp: pc.localDescription.sdp };
  }

  // Can friends on other networks reach this one? Two address services are asked from the same socket.
  //   open:    both saw the same port, so a direct link usually works.
  //   strict:  each saw another port, so the address a friend is given is already wrong.
  //   blocked: nobody answered, though the phone has internet.
  //   '':      not known, for example when only one of them answered.
  async function check() {
    const pc = newPc(true), ports = new Map(); // one entry for each socket of this phone
    try {
      let quick = false;
      pc.onicecandidate = ({ candidate: c }) => {
        if (c?.type !== 'srflx' || c.protocol !== 'udp' || c.address?.includes(':')) return;
        const from = `${c.relatedAddress}:${c.relatedPort}`;
        ports.set(from, (ports.get(from) || new Set()).add(c.port));
      };
      pc.createDataChannel('check');
      await pc.setLocalDescription(await pc.createOffer());
      // A service that does not answer keeps the search going for longer than this.
      await new Promise((res) => {
        const done = () => { if (pc.iceGatheringState === 'complete') { quick = true; res(); } };
        pc.addEventListener('icegatheringstatechange', done); done(); setTimeout(res, 5000);
      });
      if ([...ports.values()].some((p) => p.size > 1)) return 'strict';
      if (!ports.size) return !quick && navigator.onLine ? 'blocked' : '';
      return quick && cfg.iceServers.length > 1 ? 'open' : '';
    } catch { return ''; } finally { pc.close(); }
  }

  // ---- matchmaking (PeerJS server protocol, used only as a mailbox) ----
  // The public server hangs up on any message that is not shaped exactly like the PeerJS client's own.
  const parcel = (type, sdp, id, metadata) => ({ sdp: { type, sdp }, type: 'data', connectionId: id,
    ...(type === 'offer' && { label: id, reliable: true, serialization: 'raw', ...(metadata && { metadata }) }) });
  const sdpIn = (m) => (typeof m.payload?.sdp?.sdp === 'string' ? m.payload.sdp.sdp : '');
  class Mailbox {
    constructor(id, token) { this.id = id; this.token = token; this.nobody = ''; this.mute = 0; this.dead = false; this.wait = 1000; this.connect(); }
    connect() {
      if (this.dead) return;
      const q = new URLSearchParams({ id: this.id, token: this.token, version: '1.5.4' });
      let ws; try { ws = new WebSocket(`${cfg.broker}&${q}`); } catch { return this.onstate?.('down'); }
      this.ws = ws;
      ws.onmessage = (e) => {
        if (this.ws !== ws) return;
        let m; try { m = JSON.parse(e.data); } catch { return; }
        this.heard = true;
        if (m.type === 'OPEN') { this.wait = 1000; this.up = true; this.held?.splice(0).forEach((s) => ws.send(s)); this.onstate?.('up'); }
        else if (m.type === 'ID-TAKEN') this.onstate?.('taken');
        else if (m.src === this.nobody) this.mute = 0;
        else if (m.src || m.type === 'EXPIRE') this.onmail?.(m);
      };
      ws.onclose = (e) => {
        if (this.ws !== ws) return;
        this.why = e.code;
        this.up = false; clearInterval(this.beat);
        if (this.dead) return;
        this.onstate?.('down');
        this.retry = setTimeout(() => this.connect(), this.wait);
        this.wait = Math.min(this.wait * 2, 15000);
      };
      clearInterval(this.beat);
      this.beat = setInterval(() => ws.readyState === 1 && ws.send('{"type":"HEARTBEAT"}'), 5000);
    }
    // A phone that slept or changed network can hold a line that looks open but is dead, and nobody is told.
    // So a note goes to an id that nobody has. The service must reply that it expired, after 5 to 6 seconds, or the line is
    // replaced. Never write to this phone's own id: the service hangs up on that, and nobody can join until the line is back.
    // Two new lines in a row without a reply mean that this service does not send one, so its silence proves nothing.
    check() {
      const ws = this.ws;
      if (this.dead || !this.up || this.checking) return;
      this.heard = false; this.checking = true; this.nobody = `tablebox-n-${rand(16)}`; // a new one each time, so a late reply is not taken for this one
      this.post('CANDIDATE', this.nobody, { candidate: { candidate: 'candidate:1 1 udp 1 0.0.0.0 9 typ host', sdpMid: '0', sdpMLineIndex: 0 }, type: 'data', connectionId: 'dc_check' });
      setTimeout(() => {
        this.checking = false; this.nobody = '';
        if (this.dead || this.heard || this.ws !== ws || !this.up || this.mute > 1) return;
        this.mute++; this.up = false; this.onstate?.('down'); this.connect(); try { ws.close(); } catch {}
      }, 8000);
    }
    // A message written while the line is down goes out when it is back.
    post(type, dst, payload) { const s = JSON.stringify({ type, dst, payload }); this.up ? this.ws.send(s) : this.held = [...(this.held || []), s].slice(-8); }
    wake() { if (!this.dead && this.ws?.readyState > 1) { clearTimeout(this.retry); this.wait = 1000; this.connect(); } else this.check(); }
    close() { this.dead = true; clearInterval(this.checks); clearTimeout(this.retry); clearInterval(this.beat); try { this.ws?.close(); } catch {} }
  }
  const roomId = (code) => `tablebox-${code}`;

  function hostRoom(code, token, { onlink, onstate }) {
    const box = new Mailbox(roomId(code), token);
    box.onstate = onstate;
    const pending = new Map();
    // One check after the other, each about 9 seconds, so a dead line is found while a joining phone is still asking.
    box.checks = setInterval(() => box.check(), 2000);
    box.onmail = async (m) => {
      const offer = m.type === 'OFFER' && sdpIn(m);
      if (!offer) return;
      // The same request again means our answer got lost, so it is sent again.
      const id = m.payload.connectionId, old = pending.get(id);
      if (old) { if (old.answer) box.post('ANSWER', m.src, old.answer); return; }
      const mine = {}; pending.set(id, mine);
      const told = m.payload.metadata;
      if (told?.report) Log.receive(told.from, told.report);
      const log = Log.start('host', 'code', code);
      log.note('request received');
      try {
        const { link, sdp } = await makeAnswer(offer, true, log);
        onlink(link);
        log.note(box.up ? 'answer sent' : 'answer waiting, join service down');
        box.post('ANSWER', m.src, mine.answer = parcel('answer', sdp, id));
        setTimeout(() => { pending.delete(id); if (!link.opened) link.close(); }, 20000);
      } catch (e) { pending.delete(id); log.note(`bad request: ${e.message}`); log.end('failed'); console.warn('Bad offer', e); }
    };
    return box;
  }

  // `about` is this phone's report on an earlier failed try. It rides along with the next request, for the host to share.
  function joinRoom(code, about) {
    return new Promise((res, rej) => {
      const box = new Mailbox(`tablebox-g-${rand(16)}`, rand(12)), log = Log.start('guest', 'code', code);
      const id = `dc_${rand(12)}`;
      let link, offer, retry, sends = 0, misses = 0, asked = false, answered = false, done = false;
      const ask = () => { if (!box.up) return; sends++; clearTimeout(retry); retry = setTimeout(() => { if (!done && !answered && sends < 4) ask(); }, 6000); box.post('OFFER', roomId(code), parcel('offer', offer, id, about)); log.note('request sent'); };
      const stop = (result) => {
        if (done) return;
        done = true; clearTimeout(t); clearTimeout(retry);
        if (result) {
          log.end(result); link?.close();
          const e = Log.explain(log);
          rej(Object.assign(new Error(e.what), { fix: e.fix }));
        }
        box.close();
      };
      const t = setTimeout(() => stop(answered ? 'failed' : !link ? 'no-service' : box.drops ? 'dropped' : 'no-answer'), 20000);
      box.onstate = async (s) => {
        if (done) return;
        if (s === 'down') { if (offer) box.drops = (box.drops || 0) + 1; log.note(`join service down (${box.why ?? 'blocked'})`); }
        if (s !== 'up') return;
        log.note('join service ready');
        // Dropped before the answer came: ask once more on the new line.
        if (offer && !answered) ask();
        if (link || asked) return;
        asked = true;
        const o = await makeOffer(true, log);
        link = o.link;
        if (done) return link.close();
        link.onopen = () => { stop(); res(link); };
        link.onclose = () => stop('failed');
        offer = o.sdp; ask();
      };
      box.onmail = (m) => {
        // The host's line may be coming back at this very moment, so one more request goes out before giving up.
        if (m.type === 'EXPIRE') { if (answered || done) return; if (++misses > 1) stop('no-room'); else { log.note('host not found, asking again'); ask(); } }
        else if (m.type === 'ANSWER' && link && !answered && sdpIn(m)) {
          answered = true; log.note('host answered');
          link.pc.setRemoteDescription({ type: 'answer', sdp: sdpIn(m) }).catch((e) => { log.note(`bad answer: ${e.message}`); stop('failed'); });
        }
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
    // Only a few addresses fit in the code. Wifi and hotspot ones go first, or mobile data could push them out.
    const wifi = (c) => /^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(c) ? 0 : 1;
    cands.sort((a, b) => wifi(a) - wifi(b));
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
  // The host starts the encryption, since it is the last to be ready: it may scan the reply a minute after it was made.
  // If the guest started, its first tries would go unheard and the next ones come ever more slowly.
  async function offlineOffer() {
    const log = Log.start('host', 'QR');
    try {
      const { link, sdp } = await makeOffer(false, log);
      return { link, code: shrink(sdp), cancel() { log.drop(); link.close(); }, async accept(ans) {
        await link.pc.setRemoteDescription({ type: 'answer', sdp: grow(ans, 'passive') });
        log.note('reply scanned');
        setTimeout(() => link.opened || link.close(), 25000);
      } };
    } catch (e) { log.note(e.message); log.end('failed'); throw e; }
  }
  async function offlineAnswer(code) {
    const log = Log.start('guest', 'QR');
    log.note('code scanned');
    try {
      const { link, sdp } = await makeAnswer(grow(code, 'active'), false, log);
      return { link, code: shrink(sdp) };
    } catch (e) { log.note(e.message); log.end('failed'); throw e; }
  }

  return { rand, check, hostRoom, joinRoom, offlineOffer, offlineAnswer };
})();
