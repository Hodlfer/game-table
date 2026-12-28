(() => {
  const app = document.getElementById('app');
  const COLORS = ['#e2452b', '#1c86c7', '#f0b429', '#7b4bb3', '#1f9d75', '#e8729c', '#8a5a34', '#4a4a55'];
  const PREVIEW = window.PREVIEW || null;
  const local = {
    get(k, d = null) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };
  const session = {
    get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { v ? sessionStorage.setItem(k, v) : sessionStorage.removeItem(k); } catch {} },
  };
  const me = local.get('me') || { token: Net.rand(20), name: '' };
  local.set('me', me);
  let host = null, guest = null;

  // ---- small helpers ----
  const h = (tag, props = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (k === 'style') el.style.cssText = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    el.append(...kids.flat(9).filter((x) => x != null && x !== false));
    return el;
  };
  const show = (...kids) => { document.querySelectorAll('dialog,.cover').forEach((d) => d.remove()); app.replaceChildren(...kids); scrollTo(0, 0); };
  let toastT;
  const toast = (t) => { const el = document.getElementById('toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('on'), 4000); };
  const dialog = (...kids) => {
    const d = h('dialog', { onclose: () => d.remove() }, h('div', {}, ...kids));
    document.body.append(d); d.showModal(); return d;
  };
  const qr = (text) => {
    const q = qrcode(0, 'L'); q.addData(text); q.make();
    const box = h('div', { class: 'qr' }); box.innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); return box;
  };
  const base = () => location.href.split('#')[0];
  // Opens the phone's own share sheet, so a report goes out by chat in two taps.
  async function sendReport() {
    const text = Log.report(me.name);
    if (!navigator.share) return copy(text);
    try { await navigator.share({ text }); } catch (e) { if (e.name !== 'AbortError') copy(text); }
  }
  const reportButton = () => h('button', { type: 'button', onclick: sendReport }, 'Send connection report');
  // Android 17: get the wifi permission before the first game instead of failing in the middle of it.
  const nearbyScreen = (next) => {
    session.set('nearby', '1');
    const page = h('div', { class: 'page' }, h('h1', {}, 'Allow nearby devices'),
      h('p', {}, 'Android keeps this page off the wifi until you allow it. Without that, the other phones cannot reach this one.'),
      h('p', {}, 'Press Continue, then Allow each time you are asked.'),
      h('button', { class: 'go', onclick: () => {
        Log.askNearby();
        page.replaceChildren(h('h1', {}, 'Allow nearby devices'), h('p', {}, 'Press Allow each time you are asked. There may be two questions, one from the browser and one from Android.'),
          h('p', {}, 'Nothing asked? Open Settings, Apps, Chrome (or the browser you use), Permissions, Nearby devices, and choose Allow.'), h('button', { class: 'go', onclick: next }, 'Done'));
      } }, 'Continue'), h('button', { class: 'text', onclick: next }, 'Skip'));
    show(page);
  };
  async function nearbyFirst(next) {
    await Log.ready;
    if (!PREVIEW && Log.needsAsk() && !session.get('nearby')) nearbyScreen(next); else next();
  }
  const nearbyButton = (t, next) => Log.canAsk() && t && Log.explain(t).id === 'BLOCKED' && h('button', { type: 'button', class: 'go', onclick: () => nearbyScreen(next) }, 'Allow nearby devices');
  function reportScreen() {
    const d = dialog(h('h2', {}, 'Connection report'), h('p', {}, 'It has your name here, phone model, browser and wifi address. It has nothing from your games.'),
      h('pre', { class: 'report' }, Log.report(me.name)), h('button', { class: 'go', onclick: sendReport }, 'Send'), h('button', { onclick: () => d.close() }, 'Close'));
  }
  let lock;
  const awake = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch {} };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (host || guest)) { awake(); host?.box?.wake(); } });
  // The phone's back button opens the menu instead of dropping the game.
  let guardOn = false;
  const guard = () => { if (!guardOn) { guardOn = true; try { history.pushState(null, ''); } catch {} } };
  addEventListener('popstate', () => { if (!guardOn) return; guardOn = false; if (host?.started || guest?.playing) { guard(); if (!document.querySelector('dialog')) menu(); } else if (host || guest) leave(); });

  // ---- shelf ----
  async function shelf() {
    host = guest = null; try { lock?.release(); } catch {}
    const [packs, saves] = await Promise.all([Store.all('packs'), Store.all('saves')]).catch(() => [[], []]);
    const mine = packs.filter((p) => !p.borrowed).sort((a, b) => a.meta.title.localeCompare(b.meta.title));
    const add = (go) => h('label', { class: 'file' }, 'Add a game pack', h('input', { type: 'file', hidden: true, onchange: (e) => e.target.files[0] && importPack(e.target.files[0]) }));
    show(h('div', { class: 'page' },
      h('h1', {}, PREVIEW ? 'Try it on this phone' : 'Game table'),
      !PREVIEW && h('div', { class: 'row' }, h('button', { class: mine.length ? '' : 'go', onclick: () => joinScreen() }, 'Join a game'), mine.length ? add() : null),
      mine.length ? h('div', { class: 'shelf' }, mine.map((p) => box(p, saves.find((s) => s.game === p.meta.id)))) :
        h('div', { class: 'empty' }, h('h2', {}, 'No games on this phone yet'), h('p', {}, 'Download a .bgame pack from your collection, then add it here. It stays on this phone.'), add()),
      !PREVIEW && h('button', { class: 'text', onclick: reportScreen }, 'Phones not connecting? Open the report'),
      !PREVIEW && h('p', { class: 'off', style: 'text-align:center' }, `Version ${Log.version}`)));
  }
  function box(p, save) {
    const lid = h('div', { class: 'lid' }, p.cover ? h('img', { src: URL.createObjectURL(p.cover), alt: '' }) : p.meta.title);
    const { min, max } = p.meta.players;
    return h('article', { class: 'box' }, lid,
      h('div', {}, h('h2', {}, p.meta.title), h('p', {}, `${min === max ? min : `${min} to ${max}`} players${p.meta.minutes ? `, about ${p.meta.minutes} minutes` : ''}`)),
      h('div', { class: 'row' },
        save && h('button', { class: 'go', onclick: () => openHost(p, save) }, 'Resume game'),
        h('button', { class: save ? '' : 'go', onclick: () => {
          if (!save) return openHost(p);
          const d = dialog(h('h2', {}, 'Start over?'), h('p', {}, 'The saved game will be replaced once the new one starts.'),
            h('button', { class: 'go', onclick: () => { d.close(); openHost(p); } }, 'Start a new game'), h('button', { onclick: () => d.close() }, 'Keep the saved game'));
        } }, save ? 'New game' : 'Host a game'),
        !PREVIEW && h('button', { class: 'text', onclick: () => {
          const d = dialog(h('h2', {}, `Remove ${p.meta.title}?`), h('p', {}, 'This removes the pack and its saved game from this phone. You can add the pack again later.'),
            h('button', { class: 'go', onclick: async () => { d.close(); await Store.del('packs', p.meta.id); await Store.del('saves', p.meta.id); shelf(); } }, 'Remove'), h('button', { onclick: () => d.close() }, 'Keep it'));
        } }, 'Remove')));
  }
  async function importPack(file) {
    try {
      const pack = await Pack.parse(file);
      const blob = new Blob([await file.arrayBuffer()]);
      await Store.put('packs', pack.meta.id, { meta: pack.meta, blob, cover: pack.meta.cover ? new Blob([await pack.files[pack.meta.cover].arrayBuffer()], { type: pack.files[pack.meta.cover].type }) : null });
      navigator.storage?.persist?.();
      toast(`${pack.meta.title} is on your shelf`); shelf();
    } catch (e) { toast(e.name === 'QuotaExceededError' ? 'This phone is out of storage space.' : e.message); }
  }

  // ---- game frame ----
  const asset = (() => { const c = {}; return (n) => (c[n] ??= window.INLINE?.[n] ? Promise.resolve(window.INLINE[n]) : fetch(n).then((r) => { if (!r.ok) throw new Error('The app did not load fully. Reload the page.'); return r.text(); })); })();
  async function makeFrame(pack, onmsg) {
    const [js, css] = await Promise.all([asset('runtime.js'), asset('runtime.css')]);
    const el = h('iframe', { sandbox: 'allow-scripts', title: pack.meta.title });
    const waiting = [];
    const f = { el, live: false, send(m) { f.live ? el.contentWindow?.postMessage(m, '*') : waiting.push(m); }, end() { removeEventListener('message', hear); el.remove(); } };
    const hear = (e) => {
      if (e.source !== el.contentWindow || !e.data) return;
      if (e.data.t === 'boot') el.contentWindow.postMessage({ t: 'init', files: pack.files }, '*');
      else if (e.data.t === 'ready') { f.live = true; waiting.splice(0).forEach(f.send); }
      else if (e.data.t === 'crash') { console.error(e.data.text); toast(`Game error: ${e.data.text}`); }
      else onmsg(e.data);
    };
    addEventListener('message', hear);
    el.srcdoc = `<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src 'unsafe-inline';style-src 'unsafe-inline';img-src blob: data:;font-src blob: data:;media-src blob: data:"><style>${css}</style><body><div id="root"></div><script>${js}<\/script>`;
    return f;
  }
  function tableScreen(frame, title) {
    const status = h('b', {}, title), pass = h('button', { class: 'go', hidden: true }, 'Pass the phone');
    const stage = h('div', { class: 'stage' }, frame.el);
    show(h('div', { class: 'table' }, h('div', { class: 'bar' }, status, pass, h('button', { onclick: menu }, 'Menu')), stage));
    awake(); guard();
    return { status, pass, stage };
  }
  const turnText = (players, active, over, seat) => over ? over.text || 'Game over' : active.includes(seat) ? 'Your turn' : active.length === 1 ? `${players[active[0]].name}’s turn` : 'Waiting for the others';

  // ---- hosting ----
  async function openHost(rec, save) {
    const pack = await Pack.parse(rec.blob);
    host = {
      since: Date.now(), pack, code: save?.code || Net.rand(5), token: save?.token || Net.rand(12), started: !!save,
      seats: save ? save.seats.map((s) => ({ ...s, link: null })) : [{ id: me.token, name: me.name || 'Host', local: true }],
      state: save?.state || null, history: save?.history || [], options: save?.options || Object.fromEntries((pack.meta.options || []).map((o) => [o.id, o.choices[0].id])),
      views: null, active: [], over: null, net: 'connecting', sending: new Set(),
    };
    Log.clearInbox();
    if (!PREVIEW) host.box = Net.hostRoom(host.code, host.token, {
      onlink: addLink,
      onstate: (s) => { if (host) { host.net = s; paintNet(); } },
    });
    const mine = host, go = (f) => nearbyFirst(() => host === mine && f());
    if (save) return go(startHost);
    if (!me.name) askName(() => go(lobby)); else go(lobby);
  }
  function askName(next, label = 'Continue') {
    const input = h('input', { id: 'name', maxlength: 20, autocomplete: 'nickname', value: me.name });
    show(h('form', { class: 'page', onsubmit: (e) => { e.preventDefault(); const n = input.value.trim(); if (!n) return input.focus(); me.name = n; local.set('me', me); if (host) host.seats[0].name = n; next(); } },
      h('h1', {}, 'What should we call you?'), h('label', { for: 'name' }, 'Your name', input), h('button', { class: 'go' }, label), h('button', { type: 'button', class: 'text', onclick: leave }, 'Back')));
    input.focus();
  }
  const players = () => host.seats.map((s, i) => ({ name: s.name, color: COLORS[i], here: !!(s.local || s.link?.opened) }));
  const netText = () => ({ up: '', connecting: 'Getting the join code ready…', down: 'No internet for the join code. Use “Join without internet”.', taken: 'This join code is busy. Go back and host again.' })[host.net] || '';
  function paintNet() { const el = document.getElementById('net'); if (el) el.textContent = netText(); }
  const invite = () => [qr(`${base()}#j-${host.code}`), h('p', { class: 'code' }, host.code.toUpperCase()),
    h('p', { id: 'net', role: 'status' }, netText()),
    h('div', { id: 'trouble', role: 'status' }, trouble()),
    h('button', { onclick: offlineHost }, 'Join without internet')];
  // The host learns when a phone found the game but could not get in.
  function trouble() {
    const t = Log.last();
    if (!host || !t || t.role !== 'host' || t.at < host.since || !t.result || t.result === 'connected') return [];
    const e = Log.explain(t);
    return [h('b', {}, 'A phone tried to join but could not connect.'), h('p', {}, `${e.what} ${e.fix}`), !host.started && nearbyButton(t, lobby), reportButton()].filter(Boolean);
  }
  Log.onchange = () => document.getElementById('trouble')?.replaceChildren(...trouble());

  function lobby() {
    guard(); awake();
    const { min, max } = host.pack.meta.players, n = host.seats.length;
    const start = h('button', { class: 'go', disabled: n < min, onclick: () => startHost() }, n < min ? `Waiting for ${min - n} more` : `Start with ${n} players`);
    show(h('div', { class: 'page' }, h('h1', {}, host.pack.meta.title),
      !PREVIEW && h('section', { class: 'panel' }, h('h2', {}, 'Scan to join'), h('p', {}, 'Friends on the same wifi point their camera here.'), ...invite()),
      h('section', { class: 'panel' }, h('h2', {}, 'Players'), seatList(false),
        n < max && h('button', { onclick: addLocal }, 'Add a player on this phone'),
        (host.pack.meta.options || []).map((o) => h('label', {}, o.label, h('select', { onchange: (e) => { host.options[o.id] = e.target.value; } }, o.choices.map((c) => h('option', { value: c.id, selected: host.options[o.id] === c.id }, c.label)))))),
      start, h('button', { class: 'text', onclick: leave }, 'Back to the shelf')));
  }
  function seatList(started) {
    return h('ul', { class: 'seats' }, host.seats.map((s, i) => h('li', {}, h('span', { class: 'dot', style: `background:${COLORS[i]}` }), h('span', {}, s.name),
      s.local ? h('span', { class: 'off' }, 'This phone') : !s.link?.opened && h('span', { class: 'off' }, s.id ? 'Disconnected' : 'Open seat'),
      !started && i > 0 && h('button', { class: 'text', onclick: () => { host.seats.splice(i, 1); s.link?.send({ t: 'bye', text: 'The host removed you from the game.' }); setTimeout(() => s.link?.close(), 300); changed(); } }, 'Remove'),
      started && !s.local && s.id && !s.link?.opened && h('button', { class: 'text', onclick: (e) => { s.id = null; persist(); e.target.closest('dialog').close(); toast(`The next person to join takes over from ${s.name}.`); } }, 'Free the seat'))));
  }
  function addLocal() {
    const input = h('input', { id: 'pname', maxlength: 20 });
    const d = dialog(h('h2', {}, 'Who else is on this phone?'), h('form', { style: 'display:grid;gap:14px', onsubmit: (e) => { e.preventDefault(); const n = input.value.trim(); if (!n) return; d.close(); if (host.seats.length < host.pack.meta.players.max) host.seats.push({ id: Net.rand(20), name: n, local: true }); changed(); } },
      h('label', { for: 'pname' }, 'Name', input), h('button', { class: 'go' }, 'Add player')));
    input.focus();
  }
  function changed() {
    if (!host) return;
    const list = players();
    host.seats.forEach((s, i) => s.link?.send({ t: 'lobby', players: list, seat: i, title: host.pack.meta.title, started: host.started }));
    if (host.started) push(); else if (!document.querySelector('dialog[open]')) lobby();
  }

  function addLink(link) {
    const mine = host;
    link.onmessage = (m) => {
      if (host !== mine) return;
      const seat = host.seats.find((s) => s.link === link);
      if (m.t === 'hello' && !seat) return seatGuest(link, m);
      if (!seat) return;
      if (m.t === 'need') { link.send({ t: 'pack', size: host.pack.blob.size }); link.sendBlob(host.pack.blob); }
      if (m.t === 'have') { link.ready = true; if (host.started) push(); }
      if (m.t === 'act' && host.started) host.frame?.send({ t: 'action', seat: host.seats.indexOf(seat), action: m.action });
      if (m.t === 'leave') { if (!host.started) host.seats.splice(host.seats.indexOf(seat), 1); link.close(); }
    };
    link.onclose = () => { if (host === mine && host.seats.some((s) => s.link === link)) { const s = host.seats.find((x) => x.link === link); s.link = null; if (host.started) toast(`${s.name} lost the connection`); changed(); } };
  }
  function seatGuest(link, m) {
    const id = String(m.token || '').slice(0, 40), name = String(m.name || 'Guest').trim().slice(0, 20) || 'Guest';
    let s = id && host.seats.find((x) => x.id === id && !x.local);
    if (s) { const old = s.link; s.link = link; if (old && old !== link) old.close(); }
    else if (!host.started && host.seats.length < host.pack.meta.players.max) host.seats.push(s = { id, name, link });
    else if (host.started && (s = host.seats.find((x) => !x.id && !x.local))) Object.assign(s, { id, name, link });
    else { link.send({ t: 'bye', text: host.started ? 'This game has already started and every seat is taken.' : 'This game is full.' }); return setTimeout(() => link.close(), 500); }
    link.send({ t: 'welcome', hash: host.pack.meta.hash, code: host.code });
    persist(); changed();
  }

  async function startHost() {
    const mine = host;
    const names = players().map(({ name, color }) => ({ name, color }));
    session.set('hosting', host.pack.meta.id);
    host.started = true;
    // A shared phone always opens covered: after a reload, nobody knows whose hands it is in.
    host.last = host.seats.findIndex((s) => s.local); host.shown = shared() ? null : host.last;
    host.frame = await makeFrame(host.pack, (m) => host === mine && fromHostFrame(m));
    if (host !== mine) return;
    host.ui = tableScreen(host.frame, host.pack.meta.title);
    if (host.state) host.frame.send({ t: 'restore', state: host.state });
    else host.frame.send({ t: 'start', players: names, options: host.options });
    changed();
  }
  function fromHostFrame(m) {
    if (m.t === 'sync') {
      if (host.state && !host.undoing && JSON.stringify(host.state) !== JSON.stringify(m.state)) host.history = [...host.history, host.state].slice(-15);
      host.undoing = false;
      Object.assign(host, { state: m.state, views: m.views, active: m.active, over: m.over });
      persist(); push();
    } else if (m.t === 'drawn') { if (host.reveal && m.id === host.reveal) { host.reveal = 0; uncover(); } }
    else if (m.t === 'act' && host.shown !== null) host.frame.send({ t: 'action', seat: host.shown, action: m.action });
    else if (m.t === 'refused') { const s = host.seats[m.seat]; s?.local ? host.frame.send({ t: 'toast', text: m.text }) : s?.link?.send({ t: 'refused', text: m.text }); }
  }
  function push() {
    if (!host?.views) return;
    const list = players();
    host.seats.forEach((s, i) => { if (s.link?.ready) s.link.sendBig({ t: 'play', view: host.views[i], players: list, seat: i, active: host.active, over: host.over }); });
    const { status, pass } = host.ui, { shown, active, over } = host;
    if (shared()) return pushShared(list);
    host.frame.send({ t: 'show', view: host.views[shown], players: list, seat: shown, active, over });
    status.textContent = turnText(list, active, over, shown); pass.hidden = true;
  }

  // ---- several players on one phone ----
  // One hand is on screen at a time. host.shown is that seat, or null while the cover is up.
  const LINGER = 1500; // time to see what your move did before your hand is covered
  const locals = () => host.seats.flatMap((s, i) => (s.local ? [i] : []));
  const shared = () => locals().length > 1;
  const uncover = () => document.querySelectorAll('.cover').forEach((c) => c.remove());
  function pushShared(list) {
    const { status, pass } = host.ui, { active, over } = host, next = locals().find((i) => active.includes(i));
    if (over && host.shown === null) return reveal(host.last);
    const done = host.shown !== null && !over && !active.includes(host.shown);
    if (!done) { clearTimeout(host.linger); host.linger = 0; host.peek = false; }
    status.textContent = over || host.shown === null || done ? turnText(list, active, over, -1) : `${list[host.shown].name}’s turn`;
    pass.hidden = !done;
    if (host.shown === null) return cover(list, next);
    host.frame.send({ t: 'show', id: host.reveal, view: host.views[host.shown], players: list, seat: host.shown, active, over });
    if (!done) return;
    pass.textContent = next === undefined ? 'Hide my hand' : `Pass to ${list[next].name}`;
    pass.onclick = hide;
    const mine = host;
    if (!host.peek && !host.linger) host.linger = setTimeout(() => host === mine && hide(), LINGER);
  }
  function hide() {
    clearTimeout(host.linger);
    Object.assign(host, { linger: 0, reveal: 0, peek: false, last: host.shown ?? host.last, shown: null });
    push();
  }
  // The cover stays up until the frame reports that the new player's view has replaced the old one.
  function reveal(seat) {
    Object.assign(host, { shown: seat, last: seat, peek: !host.active.includes(seat), reveal: ++reveals });
    push();
  }
  let reveals = 0;
  function cover(list, next) {
    uncover();
    const as = (i, go) => h('button', { class: go ? 'go' : '', onclick: () => reveal(i) }, `I’m ${list[i].name}`);
    const rest = locals().filter((i) => i !== next);
    host.ui.stage.append(h('div', { class: 'cover' },
      h('h1', {}, next === undefined ? turnText(list, host.active, null, -1) : `Pass the phone to ${list[next].name}`),
      next !== undefined && as(next, true),
      h('p', {}, next === undefined ? 'Hands are hidden. Look at yours while you wait:' : 'Or look at your own hand:'),
      h('div', { class: 'row' }, rest.map((i) => as(i)))));
  }
  let writes = Promise.resolve();
  function persist() {
    if (!host?.started || !host.state) return;
    const { pack, code, token, seats, state, history, options } = host;
    const rec = { game: pack.meta.id, code, token, state, history, options, seats: seats.map(({ id, name, local }) => ({ id, name, local })), at: Date.now() };
    writes = writes.then(() => Store.put('saves', pack.meta.id, rec)).catch(() => toast('This phone could not save the game.'));
  }

  // ---- joining without internet ----
  async function offlineHost() {
    let stream, stop = false, off;
    const d = dialog(h('h2', {}, 'Join without internet'), h('p', {}, 'Both phones need to be on the same wifi or hotspot.'));
    const body = d.firstChild;
    d.addEventListener('close', () => { stop = true; stream?.getTracks().forEach((t) => t.stop()); if (off && !off.used) off.cancel(); if (host && !host.started) lobby(); });
    // Camera access first: it also lets the browser share this phone's real wifi address, which hotspots often need.
    try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); } catch {}
    try { off = await Net.offlineOffer(); } catch (e) { body.append(h('p', {}, e.message)); return; }
    if (stop) return off.cancel();
    const use = async (text) => {
      const code = text.trim().replace(/^.*#a-/, '');
      if (off.used || !code.includes('~')) return false;
      off.used = true;
      try { addLink(off.link); await off.accept(code); toast('Connecting…'); d.close(); return true; } catch { off.used = false; toast('That is not the reply code. Try again.'); return false; }
    };
    const video = h('video', { playsinline: true, muted: true, autoplay: true });
    const paste = h('textarea', { rows: 3, 'aria-label': 'Reply code' });
    const typed = [h('label', {}, 'Paste their reply code', paste), h('button', { onclick: () => use(paste.value) }, 'Connect')];
    body.append(h('p', {}, '1. Your friend scans this with their camera.'), qr(`${base()}#o-${off.code}`), h('p', {}, '2. Their phone shows a reply code. Point this phone at it.'),
      stream ? video : h('p', {}, 'The camera is off for this page. Allow it in the browser settings, or paste the code.'),
      h('details', {}, h('summary', {}, 'No camera? Paste the codes instead'), h('div', { style: 'display:grid;gap:12px;margin-top:12px' }, h('button', { onclick: () => copy(`${base()}#o-${off.code}`) }, 'Copy my code'), ...typed)),
      h('button', { onclick: () => d.close() }, 'Cancel'));
    if (!stream) return;
    video.srcObject = stream; video.play().catch(() => {});
    if (!window.jsQR) await new Promise((r) => { const s = h('script', { src: 'vendor/jsQR.js', onload: r, onerror: r }); document.head.append(s); });
    const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
    const tick = async () => {
      if (stop || off.used) return;
      if (video.videoWidth && window.jsQR) {
        const k = Math.min(1, 800 / Math.max(video.videoWidth, video.videoHeight));
        c.width = video.videoWidth * k; c.height = video.videoHeight * k; g.drawImage(video, 0, 0, c.width, c.height);
        const hit = jsQR(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { inversionAttempts: 'dontInvert' });
        if (hit?.data.includes('~') && await use(hit.data)) return;
      }
      setTimeout(tick, 120);
    };
    tick();
  }
  const copy = async (t) => { try { await navigator.clipboard.writeText(t); toast('Copied'); } catch { toast('Copying is blocked on this page.'); } };
  async function offlineGuest(code) {
    const wait = h('p', {}, 'Preparing the reply…');
    const page = h('div', { class: 'page' }, h('h1', {}, 'Show this to the host'), wait, h('button', { class: 'text', onclick: leave }, 'Cancel'));
    show(page);
    try {
      const { link, code: ans } = await Net.offlineAnswer(code);
      guest = { offline: true };
      link.onopen = () => play(link);
      link.onclose = () => { if (guest && !guest.link) { const e = Log.explain(link.log); page.querySelector('.qr')?.remove(); wait.textContent = `${e.what} ${e.fix} Then ask the host for a new code.`; wait.after(...[nearbyButton(link.log, leave), reportButton()].filter(Boolean)); } };
      wait.textContent = 'The host points their phone at this code. The game opens by itself.';
      if (!link.closed) wait.after(qr(ans), h('button', { onclick: () => copy(ans) }, 'Copy the code instead'));
    } catch (e) { wait.textContent = `${e.message} Ask the host for a new code.`; wait.after(reportButton()); }
  }

  // ---- joining ----
  function joinScreen(code = '') {
    const input = h('input', { id: 'code', maxlength: 5, value: code, autocapitalize: 'characters', autocomplete: 'off', spellcheck: 'false', style: 'text-transform:uppercase;letter-spacing:.12em' });
    const name = h('input', { id: 'name', maxlength: 20, value: me.name, autocomplete: 'nickname' });
    show(h('form', { class: 'page', onsubmit: (e) => { e.preventDefault(); const c = input.value.trim().toLowerCase(), n = name.value.trim(); if (!n) return name.focus(); if (c.length !== 5) { toast('The join code has 5 characters.'); return input.focus(); } me.name = n; local.set('me', me); nearbyFirst(() => join(c)); } },
      h('h1', {}, 'Join a game'), h('p', {}, 'Scan the host’s code with your camera, or type it here.'),
      h('label', { for: 'name' }, 'Your name', name), h('label', { for: 'code' }, 'Join code', input),
      h('button', { class: 'go' }, 'Join'), h('button', { type: 'button', class: 'text', onclick: leave }, 'Back')));
  }
  const waiting = (title, text) => show(h('div', { class: 'page' }, h('h1', {}, title), h('p', { role: 'status' }, text), h('button', { class: 'text', onclick: leave }, 'Leave')));
  let failed = ''; // this phone's report on its last failed try
  async function join(code, again = 0) {
    const mine = guest = guest?.code === code ? guest : { code };
    if (!location.hash) try { history.replaceState(null, '', `${base()}#j-${code}`); } catch {}
    if (!again) waiting('Joining…', 'If your browser asks to reach devices on your local network, choose Allow.');
    try {
      const link = await Net.joinRoom(code, failed && { from: me.token.slice(0, 6), report: failed });
      if (guest !== mine) return link.close();
      failed = ''; play(link);
    } catch (e) {
      if (guest !== mine) return;
      if (again && again < 40) return setTimeout(() => guest === mine && join(code, again + 1), Math.min(1000 * again, 8000));
      failed = Log.own(me.name, 1).slice(0, 1500);
      show(h('div', { class: 'page' }, h('h1', {}, 'Could not join'), h('p', {}, e.message), e.fix && h('p', {}, e.fix), nearbyButton(Log.last(), () => { guest = null; join(code); }), h('button', { class: Log.canAsk() ? '' : 'go', onclick: () => { guest = null; join(code); } }, 'Try again'), reportButton(), h('button', { class: 'text', onclick: leave }, 'Back to the shelf')));
    }
  }
  function play(link) {
    const g = guest; g.link = link; guard(); awake();
    let parts = null, got = 0;
    link.onmessage = async (m) => {
      if (guest !== g) return;
      if (m.t === 'welcome') {
        g.code ||= String(m.code); // QR-only guests can come back through the join code when there is internet
        if (g.pack?.meta.hash === m.hash) return link.send({ t: 'have' });
        const rec = (await Store.all('packs').catch(() => [])).find((p) => p.meta.hash === m.hash);
        if (rec) { g.pack = await Pack.parse(rec.blob); link.send({ t: 'have' }); } else link.send({ t: 'need' });
      } else if (m.t === 'pack') { parts = []; got = 0; g.size = m.size; guestLobby(); }
      else if (m.t === 'lobby') { g.players = m.players; g.title = m.title; g.seat = m.seat; if (!g.playing) guestLobby(); }
      else if (m.t === 'play') { g.last = m; g.playing = true; guestTable(); }
      else if (m.t === 'refused') g.frame?.send({ t: 'toast', text: m.text });
      else if (m.t === 'bye') { g.gone = true; link.close(); guest = null; show(h('div', { class: 'page' }, h('h1', {}, 'You’re out of the game'), h('p', {}, m.text), h('button', { class: 'go', onclick: leave }, 'Back to the shelf'))); }
    };
    link.onbinary = async (b) => {
      if (!parts) return;
      parts.push(b); got += b.byteLength;
      const bar = document.getElementById('load'); if (bar) bar.value = got / g.size;
      if (got < g.size) return;
      const blob = new Blob(parts); parts = null; g.size = 0;
      g.pack = await Pack.parse(blob);
      // One borrowed pack is kept so reconnecting is instant; it never shows on the shelf.
      Store.put('packs', '~borrowed', { borrowed: true, meta: g.pack.meta, blob }).catch(() => {});
      link.send({ t: 'have' }); if (!g.playing) guestLobby();
    };
    link.onclose = () => {
      if (guest !== g || g.gone) return;
      g.link = null; parts = null;
      if (g.ui) g.ui.status.textContent = 'Reconnecting…';
      if (g.offline && g.ui) g.ui.status.textContent = 'Reconnecting… No internet? Scan the host’s code again.';
      if (!g.playing) waiting('Reconnecting…', 'The host may have locked their phone or switched apps.');
      join(g.code, 1);
    };
    link.send({ t: 'hello', token: me.token, name: me.name });
  }
  function guestLobby() {
    const g = guest;
    show(h('div', { class: 'page' }, h('h1', {}, g.title || 'Joining…'), h('p', {}, g.size ? 'Getting the game from the host.' : 'You’re in. The host will start the game.'),
      g.size ? h('progress', { id: 'load', max: 1, value: 0 }) : null,
      h('section', { class: 'panel' }, h('h2', {}, 'Players'), h('ul', { class: 'seats' }, (g.players || []).map((p, i) => h('li', {}, h('span', { class: 'dot', style: `background:${p.color}` }), h('span', {}, p.name), i === g.seat && h('span', { class: 'off' }, 'You'))))),
      h('button', { class: 'text', onclick: leave }, 'Leave')));
  }
  async function guestTable() {
    const g = guest;
    if (!g.framing) {
      g.framing = true;
      g.frame = await makeFrame(g.pack, (m) => { if (m.t !== 'act') return; g.link?.opened ? g.link.send({ t: 'act', action: m.action }) : g.frame.send({ t: 'toast', text: 'Reconnecting to the host. Try again in a moment.' }); });
      if (guest !== g) return;
      g.ui = tableScreen(g.frame, g.title);
    }
    if (!g.ui) return;
    const m = g.last;
    g.ui.status.textContent = turnText(m.players, m.active, m.over, m.seat);
    g.frame.send({ ...m, t: 'show' });
  }

  // ---- menu ----
  function menu() {
    const s = host || guest; if (!s) return;
    const rules = s.pack?.files['rules.html'];
    const d = dialog(h('h2', {}, s.pack.meta.title), host && seatList(true),
      host && !PREVIEW && h('button', { onclick: () => { d.close(); const x = dialog(h('h2', {}, 'Scan to join'), ...invite(), h('button', { onclick: () => x.close() }, 'Close')); } }, 'Show the join code'),
      host && h('button', { disabled: !host.history.length, onclick: () => { d.close(); host.undoing = true; host.state = host.history.pop(); host.frame.send({ t: 'restore', state: host.state }); toast('Took back the last move'); } }, 'Undo the last move'),
      rules && h('button', { onclick: async () => { d.close(); const x = dialog(h('h2', {}, 'Rules'), h('iframe', { sandbox: '', title: 'Rules', srcdoc: `<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>body{font:17px/1.55 system-ui;margin:18px;color:#2a1a3a}h1,h2{line-height:1.15}</style>${await rules.text()}` }), h('button', { onclick: () => x.close() }, 'Close')); } }, 'Read the rules'),
      h('button', { onclick: () => { d.close(); leave(); } }, host ? 'Save and go to the shelf' : 'Leave the game'),
      h('button', { class: 'go', onclick: () => d.close() }, 'Back to the game'));
  }
  function leave() {
    const H = host, G = guest; host = guest = null; guardOn = false; session.set('hosting', null);
    if (H) { H.box?.close(); H.frame?.end(); H.seats.forEach((s) => { s.link?.send({ t: 'bye', text: H.started ? 'The host closed the game. It is saved on their phone.' : 'The host closed the game.' }); setTimeout(() => s.link?.close(), 300); }); }
    if (G) { G.gone = true; G.link?.send({ t: 'leave' }); setTimeout(() => G.link?.close(), 300); G.frame?.end(); }
    if (location.hash) try { history.replaceState(null, '', base()); } catch {}
    writes.then(shelf);
  }

  // ---- start ----
  async function route() {
    // Android can discard a background tab. If this tab was hosting, pick the game straight back up.
    const was = session.get('hosting');
    if (was) {
      const [rec, save] = await Promise.all([Store.get('packs', was), Store.get('saves', was)]).catch(() => []);
      if (rec && save) return openHost(rec, save);
      session.set('hosting', null);
    }
    const m = location.hash.match(/^#([jo])-(.+)$/);
    if (!m || PREVIEW) return shelf();
    if (m[1] === 'j') return me.name ? nearbyFirst(() => join(m[2].toLowerCase())) : joinScreen(m[2]);
    const reply = () => nearbyFirst(() => offlineGuest(decodeURIComponent(m[2])));
    me.name ? reply() : askName(reply);
  }
  addEventListener('hashchange', () => { if (location.hash && !host && !guest) route(); });
  if (PREVIEW) {
    const bytes = Uint8Array.from(atob(PREVIEW), (c) => c.charCodeAt(0));
    Pack.parse(new Blob([bytes])).then((p) => Store.put('packs', p.meta.id, { meta: p.meta, blob: p.blob, cover: p.files[p.meta.cover] || null }).catch(() => {})).then(route);
  } else {
    route();
    if ('serviceWorker' in navigator && isSecureContext) {
      // A new version takes over at once, unless someone is in a game.
      const had = navigator.serviceWorker.controller;
      navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !host && !guest && !document.querySelector('dialog,form')) location.reload(); });
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  }
})();
