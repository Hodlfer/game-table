// Connection reports: what each attempt to link two phones did, in words short enough for a chat message.
// Kept on the phone. A guest that fails also sends its report to the host through the matchmaking service.
window.Log = (() => {
  const VERSION = 12, KEEP = 4;
  const load = () => { try { return JSON.parse(localStorage.getItem('log')) || {}; } catch { return {}; } };
  const data = { tries: [], inbox: [], ...load() };
  // A page that was closed halfway leaves its attempt open.
  data.tries.forEach((t) => { t.result ||= 'interrupted'; });
  const save = () => { try { localStorage.setItem('log', JSON.stringify(data)); } catch {} api.onchange?.(); };

  // ---- this phone ----
  const phone = { os: 'unknown system', android: 0, browser: 'unknown browser', model: '', local: '' };
  const ua = navigator.userAgent;
  {
    const os = ua.match(/Android (\d+)/), ios = ua.match(/(?:iPhone|CPU) OS (\d+[_\d]*)/);
    phone.os = os ? (/Firefox/.test(ua) && os[1] > 10 ? os[0] : 'Android') : ios ? `iOS ${ios[1].replace(/_/g, '.')}` : (ua.match(/Windows|Mac OS X|CrOS|Linux/) || [phone.os])[0];
    const b = [['Samsung Internet', /SamsungBrowser\/([\d.]+)/], ['Edge', /EdgA?\/([\d.]+)/], ['Opera', /OPR\/([\d.]+)/], ['Firefox', /(?:Firefox|FxiOS)\/([\d.]+)/], ['Chrome', /(?:Chrome|CriOS)\/([\d.]+)/], ['Safari', /Version\/([\d.]+)/]].find(([, re]) => re.test(ua));
    if (b) phone.browser = `${b[0]} ${ua.match(b[1])[1].split('.')[0]}`;
    if (/; wv\)/.test(ua)) phone.browser += ' inside another app';
  }
  // Chrome's user agent claims Android 10 on every phone, so the real version has to be asked for.
  const ready = Promise.all([
    navigator.userAgentData?.getHighEntropyValues?.(['platformVersion', 'model']).then((v) => {
      phone.model = v.model || '';
      if (v.platform === 'Android') { phone.android = parseInt(v.platformVersion) || 0; if (phone.android) phone.os = `Android ${phone.android}`; }
    }),
    ...['local-network-access', 'local-network'].map((name) => navigator.permissions?.query({ name }).then((p) => { phone.local = p.state; p.onchange = () => { phone.local = p.state; }; })),
  ].map((p) => Promise.resolve(p).catch(() => {})));
  const phoneLine = () => [phone.os, phone.browser, phone.model].filter(Boolean).join(', ');

  // ---- addresses: private ones help, internet ones are left out ----
  const PRIVATE = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
  const kind = (ip) => PRIVATE.test(ip) ? ip : /\.local$/i.test(ip) ? 'hidden' : /^f[de]/i.test(ip) ? 'local IPv6' : ip.includes(':') ? 'IPv6' : 'mobile or internet';
  const addresses = (sdp) => [...new Set([...String(sdp).matchAll(/^a=candidate:\S+ \d+ udp \d+ (\S+) \d+ typ host/gim)].map((m) => kind(m[1])))];
  const nets = (list) => list.filter((a) => PRIVATE.test(a)).map((a) => a.split('.').slice(0, 3).join('.'));

  // Are the two phones behind different internet connections? true, false, or null when it cannot be told.
  // Only the answer is kept, never the addresses.
  const udp = (sdp, type) => [...String(sdp).matchAll(new RegExp(`^a=candidate:\\S+ \\d+ udp \\d+ (\\S+) \\d+ typ ${type}`, 'gim'))].map((m) => m[1]);
  const outside = (sdp) => udp(sdp, 'srflx').filter((ip) => !ip.includes(':'));
  // The first half of an internet IPv6 address belongs to the home, so two phones on one wifi share it.
  const homes = (sdp) => udp(sdp, '(?:host|srflx)').filter((ip) => /^[23][\da-f]{3}:/i.test(ip)).map((ip) => {
    const [l, r = ''] = ip.toLowerCase().split('::'), a = l.split(':'), b = r ? r.split(':') : [];
    return [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b].slice(0, 4).map((x) => parseInt(x, 16)).join(':');
  });
  const share = (a, b) => a.some((x) => b.includes(x));
  function apart(mine, theirs) {
    const a = outside(mine), b = outside(theirs);
    if (share(a, b) || share(homes(mine), homes(theirs))) return false;
    // Alike wifi addresses: the same wifi, with a phone that went out through mobile data, or two homes with the same make of router.
    if (share(nets(addresses(mine)), nets(addresses(theirs)))) return null;
    // One phone without an outside address is on another network too: on the same one, both would have found it.
    return a.length || b.length ? true : null;
  }

  // ---- one attempt ----
  class Try {
    constructor(role, way, code = '') {
      Object.assign(this, { role, way, code, at: Date.now(), net: navigator.connection?.type || '', steps: [], mine: [], theirs: [], sent: 0, answered: 0, heard: 0, near: [0, 0, 0], out: [0, 0], apart: null, result: '' });
      data.tries = [...data.tries, this].slice(-KEEP); save();
    }
    note(text) { if (!this.result && this.steps.length < 14) { this.steps.push([Date.now() - this.at, text]); save(); } }
    watch(pc) {
      pc.addEventListener('iceconnectionstatechange', () => this.note(`link ${pc.iceConnectionState}`));
      const look = async () => {
        if (this.result) return clearInterval(timer);
        this.mine = addresses(pc.localDescription?.sdp); this.theirs = addresses(pc.remoteDescription?.sdp);
        this.apart = apart(pc.localDescription?.sdp, pc.remoteDescription?.sdp);
        this.out = [pc.localDescription?.sdp, pc.remoteDescription?.sdp].map((s) => outside(s).length);
        const sum = { sent: 0, answered: 0, heard: 0 }, near = [0, 0, 0];
        try {
          const stats = await pc.getStats(), at = (id) => { const c = stats.get(id); return c?.address || c?.ip || ''; };
          stats.forEach((s) => {
            if (s.type !== 'candidate-pair') return;
            sum.sent += s.requestsSent || 0; sum.answered += s.responsesReceived || 0; sum.heard += s.requestsReceived || 0;
            // Checks that stay on the wifi are counted apart from those that go out through the internet.
            if (share(nets([at(s.localCandidateId)]), nets([at(s.remoteCandidateId)]))) [s.requestsSent, s.responsesReceived, s.requestsReceived].forEach((n, i) => { near[i] += n || 0; });
          });
        } catch { return; }
        // The browser forgets address pairs it gave up on, so keep the highest counts seen.
        for (const k in sum) this[k] = Math.max(this[k], sum[k]);
        this.near = this.near.map((n, i) => Math.max(n, near[i]));
      };
      const timer = setInterval(look, 500);
    }
    end(result) { if (this.result) return this; this.result = result; this.took = Date.now() - this.at; save(); return this; }
    drop() { data.tries = data.tries.filter((t) => t !== this); this.result = 'dropped'; save(); }
  }

  // ---- what went wrong, and what to do about it ----
  // Android 17 keeps a browser off the local network, silently, until it has the Nearby devices permission.
  // Chrome only asks Android for it after asking about the site, and any request to a wifi address makes it ask about the site.
  // The address does not matter and nothing has to answer. Other browsers block the request or do not ask.
  const canAsk = () => phone.android >= 17 && !!navigator.userAgentData;
  const askNearby = () => { fetch('http://192.168.1.1/', { mode: 'no-cors', cache: 'no-store', targetAddressSpace: 'local', signal: AbortSignal.timeout(60000) }).catch(() => {}); };
  const nearby = () => {
    const who = phone.android >= 17 ? `This phone has Android ${phone.android}, which keeps browsers off the wifi until you allow it. Here,` :
      phone.android ? `Android 17 keeps browsers off the wifi until you allow it. This phone has Android ${phone.android}, so check the other one:` : 'Android 17 keeps browsers off the wifi until you allow it. On each phone that has it,';
    if (canAsk()) return `This phone has Android ${phone.android}, which keeps browsers off the wifi until you allow it. Press “Allow nearby devices”. If nothing asks you, open Settings, Apps, Chrome (or the browser you use), Permissions, Nearby devices, and choose Allow. If that does not help, the wifi may keep phones apart, so try a hotspot.`;
    return `${who} open Settings, Apps, Chrome (or the browser you use), Permissions, Nearby devices, and choose Allow. Then close and reopen this page. If that does not help, the wifi may keep phones apart, so try a hotspot.`;
  };
  let network = ''; // what Net.check said about this phone's network
  const TOGETHER = ' If you are in the same room, join the same wifi.';
  const AWAY = {
    open: `Each of you can switch between wifi and mobile data and try again. Home wifi usually works best.${TOGETHER}`,
    strict: `It is probably this phone’s network. Switch this phone between wifi and mobile data and try again.${TOGETHER}`,
  };
  AWAY.blocked = AWAY.strict;
  function explain(t) {
    const say = (id, what, fix) => ({ id, what, fix });
    if (t.result === 'connected') return say('OK', 'Connected.', '');
    if (t.result === 'no-service') return say('NO-SERVICE', 'This phone could not reach the online join service.', 'Check its internet, or ask the host to use “Join without internet”.');
    if (t.result === 'no-room') return say('NO-ROOM', 'No game is open with that code.', 'Check the code, and that the host still has the game on screen.');
    if (t.result === 'dropped') return say('SERVICE-DROPPED', 'The online join service hung up before the host could answer.', 'Try again, or ask the host to use “Join without internet”.');
    if (t.result === 'no-answer') return say('NO-ANSWER', 'The host’s phone did not answer.', 'Ask the host to reload their page and keep the game on screen, then try again.');
    if (t.result === 'interrupted') return say('INTERRUPTED', 'The page was closed before the phones connected.', 'Try again.');
    if (t.answered || t.heard) return say('HALF-OPEN', 'The phones reached each other, but the connection did not finish.', 'Try again. If it repeats, turn off any VPN on both phones.');
    if (t.apart) return say('APART', 'The phones are on different networks, and one of those networks blocks direct links.', AWAY[network] || AWAY.open);
    if (!t.mine.length) return say('NO-ADDRESS', 'The browser did not find a wifi network on this phone.', 'Join the same wifi or hotspot, then reload this page.');
    const a = nets(t.mine), b = nets(t.theirs);
    if (a.length && b.length && !a.some((n) => b.includes(n))) return say('OTHER-NETWORK', 'The phones seem to be on different networks.', 'Put both on the same wifi, turn off any VPN, then try again.');
    // A wifi address and another one next to it: mobile data is on too, and the browser may be sending through it.
    const two = (list) => list.filter((x) => PRIVATE.test(x) || x === 'mobile or internet').length > 1;
    const both = two(t.mine) ? 'This phone is on wifi and mobile data at the same time. Turn off its mobile data and try again. ' :
      two(t.theirs) ? 'The other phone is on wifi and mobile data at the same time. Turn off its mobile data and try again. ' : '';
    const what = 'The phones found each other, but nothing got through between them.';
    if (t.apart === null && share(a, b) && (t.out?.[0] || t.out?.[1])) return say('UNSURE', what, `${both}If you are on the same wifi: ${nearby()} If you are in different homes, one of you can switch to mobile data instead.`);
    return say('BLOCKED', what, both + nearby());
  }

  // ---- the message people send ----
  const clock = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const sec = (ms) => `${(ms / 1000).toFixed(1)}s`;
  function tryText(t) {
    const e = explain(t), list = (a) => a.join(', ') || 'none';
    return [
      `${clock(t.at)} ${t.role === 'host' ? 'hosting' : 'joining'}${t.code ? ` ${t.code.toUpperCase()}` : ''} by ${t.way}: ${t.result ? `${e.id}${t.took ? ` after ${sec(t.took)}` : ''}` : 'still trying'}`,
      `  here: ${list(t.mine)}${t.net ? ` (${t.net})` : ''}`, `  other phone: ${list(t.theirs)}`,
      `  checks sent ${t.sent}, answered ${t.answered}, received ${t.heard}${t.near?.[0] ? ` (on the wifi ${t.near.join(', ')})` : ''}`,
      `  same internet connection: ${t.apart === true ? 'no' : t.apart === false ? 'yes' : 'not known'}${t.out ? `, outside addresses here ${t.out[0]}, there ${t.out[1]}` : ''}`,
      `  ${t.steps.map(([ms, s]) => `${sec(ms)} ${s}`).join(' > ')}`].join('\n');
  }
  const shown = (n) => data.tries.filter((t) => t.steps.length).slice(-n);
  function own(name, n = 2) {
    const tries = shown(n), last = tries.at(-1);
    return [`${name || 'No name'}: ${phoneLine()}`, last?.result && explain(last).what, phone.local && `Site permission for local network: ${phone.local}`, network && `Network for friends far away: ${network}`, ...tries.map(tryText)].filter(Boolean).join('\n');
  }
  const report = (name) => [`Game table connection report (v${VERSION})`, own(name), ...data.inbox.map((r) => `Sent by a guest at ${clock(r.at)}\n${r.text}`)].join('\n\n');
  // Reports from guests arrive over the network: plain text, capped, one per phone.
  function receive(from, text) {
    if (typeof text !== 'string') return;
    data.inbox = [...data.inbox.filter((r) => r.from !== from), { from: String(from).slice(0, 40), at: Date.now(), text: text.slice(0, 1500) }].slice(-5); save();
  }
  const clearInbox = () => { data.inbox = []; save(); };

  const api = { version: VERSION, ready, canAsk, askNearby, needsAsk: () => canAsk() && phone.local === 'prompt', start: (...a) => new Try(...a), explain, own, report, receive, clearInbox, get network() { return network; }, set network(v) { network = v; }, last: () => shown(1)[0], onchange: null };
  return api;
})();
