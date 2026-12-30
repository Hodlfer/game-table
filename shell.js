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
  const cleanName = (n) => String(n || '').trim().slice(0, 20).trim();
  // Earlier names are kept, because a campaign copy may still list this person under one of them.
  const setMyName = (n) => { if (n !== me.name) { me.was = [me.name, ...(me.was || [])].filter((x) => x && x !== n).slice(0, 5); me.name = n; } local.set('me', me); };
  let host = null, guest = null;

  // ---- small helpers ----
  // The words fit what the page is open on: a phone, or something with a mouse and a wider screen.
  const HERE = matchMedia('(pointer:fine) and (min-width:700px)').matches ? 'computer' : 'phone';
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
    const d = h('dialog', { onclose: () => { d.remove(); toGame(); } }, h('div', {}, ...kids));
    document.body.append(d); d.showModal(); return d;
  };
  const qr = (text) => {
    const q = qrcode(0, 'L'); q.addData(text); q.make();
    const box = h('div', { class: 'qr' }); box.innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); return box;
  };
  const confirm = (title, text, yes, go, no = 'Cancel') => {
    const d = dialog(h('h2', {}, title), [].concat(text).filter(Boolean).map((t) => h('p', {}, t)),
      h('button', { class: 'go', onclick: () => { d.close(); go(); } }, yes), h('button', { onclick: () => d.close() }, no));
  };
  // Keys go to the game whenever nothing of the app is in front of it.
  const toGame = () => { const f = document.querySelector('.table iframe'); if (f && !f.inert && !document.querySelector('dialog[open]')) f.focus(); };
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
  const nearbyButton = (t, next) => Log.canAsk() && t && ['BLOCKED', 'UNSURE'].includes(Log.explain(t).id) && h('button', { type: 'button', class: 'go', onclick: () => nearbyScreen(next) }, 'Allow nearby devices');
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
    const [packs, saves, camps, sits] = await Promise.all(['packs', 'saves', 'campaigns', 'sittings'].map((s) => Store.all(s).catch(() => [])));
    const mine = packs.filter((p) => !p.borrowed).sort((a, b) => a.meta.title.localeCompare(b.meta.title));
    const add = (go) => h('label', { class: 'file' }, 'Add a game pack', h('input', { type: 'file', hidden: true, onchange: (e) => e.target.files[0] && importFile(e.target.files[0]) }));
    camps.sort((a, b) => b.at - a.at);
    const lines = (list, p) => list.map((c) => campaignLine(c, p, sits.find((s) => s.campaign === c.id)));
    const lost = camps.filter((c) => !mine.some((p) => p.meta.id === c.game));
    show(h('div', { class: 'page wide' },
      h('h1', {}, PREVIEW ? `Try it on this ${HERE}` : 'Game table'),
      !PREVIEW && h('div', { class: 'row' }, h('button', { class: mine.length ? '' : 'go', onclick: () => joinScreen() }, 'Join a game'), mine.length ? add() : null),
      mine.length ? h('div', { class: 'shelf' }, mine.map((p) => (p.meta.campaign ? campaignBox(p, lines(camps.filter((c) => c.game === p.meta.id), p)) : box(p, saves.find((s) => s.game === p.meta.id))))) :
        h('div', { class: 'empty' }, h('h2', {}, `No games on this ${HERE} yet`), h('p', {}, `Download a .bgame pack from your collection, then add it here${HERE === 'phone' ? '' : ' or drop it on this page'}. It stays on this ${HERE}.`), add()),
      lost.length ? h('section', { class: 'panel' }, h('h2', {}, 'Campaigns without their game'), h('p', {}, `Add the game pack to play them on this ${HERE}.`), h('ul', { class: 'camps' }, lines(lost))) : null,
      me.name && h('button', { class: 'text', onclick: () => nameDialog('Your name', 'Save', me.name, setMyName, shelf) }, `Playing as ${me.name}. Change name`),
      !PREVIEW && h('button', { class: 'text', onclick: reportScreen }, 'Phones not connecting? Open the report'),
      !PREVIEW && h('p', { class: 'off', style: 'text-align:center' }, `Version ${Log.version}`)));
  }
  function boxTop(p) {
    const { min, max } = p.meta.players;
    return [h('div', { class: 'lid' }, p.cover ? h('img', { src: URL.createObjectURL(p.cover), alt: '' }) : p.meta.title),
      h('div', {}, h('h2', {}, p.meta.title), h('p', {}, `${min === max ? min : `${min} to ${max}`} players${p.meta.minutes ? `, about ${p.meta.minutes} minutes${p.meta.campaign ? ' a game' : ''}` : ''}`))];
  }
  function box(p, save) {
    return h('article', { class: 'box' }, boxTop(p),
      h('div', { class: 'row' },
        save && h('button', { class: 'go', onclick: () => openHost(p, save) }, 'Resume game'),
        h('button', { class: save ? '' : 'go', onclick: () => {
          if (!save) return openHost(p);
          const d = dialog(h('h2', {}, 'Start over?'), h('p', {}, 'The saved game will be replaced once the new one starts.'),
            h('button', { class: 'go', onclick: () => { d.close(); openHost(p); } }, 'Start a new game'), h('button', { onclick: () => d.close() }, 'Keep the saved game'));
        } }, save ? 'New game' : 'Host a game'),
        !PREVIEW && h('button', { class: 'text', onclick: () => {
          const d = dialog(h('h2', {}, `Remove ${p.meta.title}?`), h('p', {}, `This removes the pack and its saved game from this ${HERE}. You can add the pack again later.`),
            h('button', { class: 'go', onclick: async () => { d.close(); await Store.del('packs', p.meta.id); await Store.del('saves', p.meta.id); shelf(); } }, 'Remove'), h('button', { onclick: () => d.close() }, 'Keep it'));
        } }, 'Remove')));
  }
  async function importFile(file) {
    const text = await file.slice(0, 16).text();
    return Campaign.isCopy(text) ? importCopy(file) : importPack(file);
  }
  async function importPack(file) {
    try {
      const pack = await Pack.parse(file);
      const blob = new Blob([await file.arrayBuffer()]);
      await Store.put('packs', pack.meta.id, { meta: pack.meta, blob, cover: pack.meta.cover ? new Blob([await pack.files[pack.meta.cover].arrayBuffer()], { type: pack.files[pack.meta.cover].type }) : null });
      navigator.storage?.persist?.();
      toast(`${pack.meta.title} is on your shelf`); shelf();
    } catch (e) { toast(e.name === 'QuotaExceededError' ? `This ${HERE} is out of storage space.` : e.message); }
  }

  // ---- campaigns on the shelf ----
  // A sitting is one game of a campaign in progress. It belongs to the campaign only as it stood when the game
  // began, so after a step back or a newer copy the old sitting no longer counts.
  const current = (c, sit) => !!sit && sit.head === Campaign.head(c);
  const live = (c, sit) => current(c, sit) && !sit.done;
  const day = (at) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  function campaignBox(p, lines) {
    return h('article', { class: 'box' }, boxTop(p), lines.length ? h('ul', { class: 'camps' }, lines) : null,
      h('div', { class: 'row' }, h('button', { class: lines.length ? '' : 'go', onclick: () => newCampaign(p) }, 'Start a new campaign'),
        !PREVIEW && h('label', { class: 'file' }, 'Bring in a copy', h('input', { type: 'file', hidden: true, onchange: (e) => e.target.files[0] && importFile(e.target.files[0]) })),
        !PREVIEW && h('button', { class: 'text', onclick: () => confirm(`Remove ${p.meta.title}?`, `This removes the game pack.${lines.length ? ` Your campaigns stay on this ${HERE}, and you can go on once you add the pack again.` : ''}`, 'Remove', async () => { await Store.del('packs', p.meta.id); shelf(); }, 'Keep it') }, 'Remove')));
  }
  function campaignLine(c, p, sit) {
    return h('li', {}, h('h3', {}, c.name), h('p', {}, c.over ? `Finished. ${c.over}` : live(c, sit) ? `${c.title}. Game in progress.` : c.title),
      !p && h('p', { class: 'off' }, c.gameTitle),
      h('div', { class: 'row' }, p && !c.over && h('button', { class: 'go', onclick: () => continueCampaign(p, c, sit) }, 'Continue'),
        h('button', { onclick: () => saveCopy(c) }, 'Save a copy'), h('button', { onclick: () => historyOf(c, sit) }, 'History')));
  }
  function historyOf(c, sit) {
    const lost = live(c, sit) && 'The game in progress will be lost.';
    const d = dialog(h('h2', {}, c.name), h('p', {}, c.over || c.title),
      c.log.length ? h('ol', { class: 'log' }, [...c.log].reverse().map((e) => h('li', {}, h('b', {}, e.n ? `Game ${e.n}. ${e.text}` : e.text),
        h('span', { class: 'off' }, [day(e.at), ...(e.players || [])].join(', ')),
        c.snaps[e.snap] && h('button', { onclick: () => {
          const to = Campaign.after(c.snaps[e.snap].played); d.close();
          confirm(`Go back to ${to}?`, ['The campaign goes on from there. Where you are now stays in the history, so you can return to it.', lost], 'Go back', () => keepCampaign(Campaign.rewind(c, e.snap)));
        } }, `Go back to ${Campaign.after(c.snaps[e.snap].played)}`)))) : h('p', {}, 'No game finished yet.'),
      h('button', { class: 'go', onclick: () => d.close() }, 'Close'),
      h('button', { class: 'text', onclick: () => { d.close(); confirm(`Delete “${c.name}”?`, [`This deletes the whole campaign and its history from this ${HERE}. Save a copy first if you may want it back.`, lost], 'Delete it', async () => { await Store.del('campaigns', c.id); await Store.del('sittings', c.id); shelf(); }, 'Keep it'); } }, 'Delete this campaign'));
  }
  async function keepCampaign(c, text) {
    try { await Store.put('campaigns', c.id, c); if (text) toast(text); } catch { toast(`This ${HERE} could not save the campaign.`); }
    shelf();
  }
  async function continueCampaign(p, c, sit) {
    if (c.schema > p.meta.schema) {
      const d = dialog(h('h2', {}, 'This campaign needs a newer game pack'), h('p', {}, `“${c.name}” was last played with version ${c.pack} of ${p.meta.title}. This ${HERE} has version ${p.meta.version}. Add the newer pack, then continue. The campaign has not been changed.`), h('button', { class: 'go', onclick: () => d.close() }, 'Close'));
      return;
    }
    if (!live(c, sit)) return openHost(p, null, { rec: c, last: sit });
    if (sit.schema === p.meta.schema) return openHost(p, sit, { rec: c });
    confirm('The game pack was updated', `Game ${c.played + 1} was started with the old pack and cannot go on with this one. You can play it again from its start. The campaign itself is safe.`, `Play game ${c.played + 1} again`, async () => {
      const rec = Campaign.note(c, `Game ${c.played + 1} started again after an update`);
      try { await Store.put('campaigns', rec.id, rec); await Store.put('sittings', rec.id, { ...sit, done: true }); } catch { return toast(`This ${HERE} could not save the campaign.`); }
      openHost(p, null, { rec, last: sit });
    });
  }
  const iPhone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  function newCampaign(p) {
    const input = h('input', { id: 'cname', maxlength: 40, autocomplete: 'off', placeholder: 'Thursday group' });
    show(h('form', { class: 'page', onsubmit: (e) => { e.preventDefault(); const name = input.value.trim(); if (!name) return input.focus(); openHost(p, null, { name }); } },
      h('h1', {}, 'Start a campaign'), h('p', {}, `${p.meta.title} is played over several games, and what happens in one carries on into the next.`),
      iPhone && !navigator.standalone && !PREVIEW && h('section', { class: 'panel' }, h('h2', {}, 'Do this first'),
        h('p', {}, 'Safari can delete a campaign when you do not open this page for a week. Pages on the Home Screen are safe from that.'),
        h('p', {}, 'Press Share, then Add to Home Screen, and open Game table from there. It starts empty, so add the game pack there and start the campaign.')),
      h('label', { for: 'cname' }, 'Name of your group or campaign', input), h('button', { class: 'go' }, 'Continue'), h('button', { type: 'button', class: 'text', onclick: leave }, 'Back')));
    input.focus();
  }

  // ---- campaign copies ----
  async function saveCopy(c) {
    const file = new File([Campaign.encode(c)], Campaign.fileName(c), { type: 'text/plain' });
    if (navigator.canShare?.({ files: [file] })) try { return await navigator.share({ files: [file] }); } catch (e) { if (e.name === 'AbortError') return; }
    const a = h('a', { href: URL.createObjectURL(file), download: file.name });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    toast(`The copy is in this ${HERE}’s downloads.`);
  }
  async function importCopy(file) {
    let copy, mine, sit;
    try { copy = Campaign.decode(await file.text()); [mine, sit] = await Promise.all([Store.get('campaigns', copy.id), Store.get('sittings', copy.id)]); } catch (e) { return toast(e.message); }
    const how = mine ? Campaign.compare(mine, copy) : 'new', put = () => keepCampaign(copy, `“${copy.name}” is on this ${HERE}.`);
    if (how === 'new') return put();
    if (how === 'same') return toast(`“${mine.name}” is already here, at the same point.`);
    const by = copy.played - mine.played, games = (n) => `${n} ${n === 1 ? 'game' : 'games'}`;
    const line = (who, c) => h('p', {}, h('b', {}, who), h('br'), `${c.over || c.title}, ${games(c.played)} finished, last changed ${day(c.at)}`);
    const d = dialog(h('h2', {}, `“${mine.name}” is already on this ${HERE}`), line(`On this ${HERE}`, mine), line('In the copy', copy),
      h('p', {}, by > 0 ? `The copy is further along, by ${games(by)}.` : by < 0 ? `This ${HERE} is further along, by ${games(-by)}.` : 'Both have finished the same number of games.',
        how === 'split' && ' They were played separately, so each has games that the other does not.', how === 'older' && ` The copy is an earlier point of the campaign on this ${HERE}.`),
      live(mine, sit) && h('p', {}, `If you replace it, the game in progress on this ${HERE} will be lost.`),
      h('button', { class: how === 'newer' ? 'go' : '', onclick: () => { d.close(); put(); } }, 'Replace with the copy'),
      h('button', { class: how === 'newer' ? '' : 'go', onclick: () => d.close() }, `Keep what is on this ${HERE}`));
  }
  // A guest's phone keeps a copy too, without questions, as long as that cannot undo anything of its own.
  async function keepGuestCopy(link, m) {
    try {
      const copy = Campaign.check(m.rec), [mine, sit] = await Promise.all([Store.get('campaigns', copy.id), Store.get('sittings', copy.id)]);
      const how = mine ? Campaign.compare(mine, copy) : 'new';
      if (how === 'new' || (how === 'newer' && !live(mine, sit))) {
        await Store.put('campaigns', copy.id, copy); navigator.storage?.persist?.();
        if (m.fresh) toast(`A copy of “${copy.name}” is saved on this ${HERE} too.`);
      } else if (how !== 'same') return m.fresh && toast(`This ${HERE} has its own version of “${copy.name}”, so it did not keep this one.`);
      link.send({ t: 'kept', head: Campaign.head(copy) });
    } catch (e) { console.warn('Campaign copy not kept', e); }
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
      else if (e.data.t === 'ready') { f.live = true; f.rules = e.data.rules; waiting.splice(0).forEach(f.send); }
      else if (e.data.t === 'crash') { console.error(e.data.text); toast(`Game error: ${e.data.text}`); }
      else if (e.data.t === 'key') press(e.data.key);
      else if (e.data.t === 'rules') f.onrules?.(e.data.html);
      else onmsg(e.data);
    };
    addEventListener('message', hear);
    el.srcdoc = `<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src 'unsafe-inline';style-src 'unsafe-inline';img-src blob: data:;font-src blob: data:;media-src blob: data:"><style>${css}</style><body><div id="root"></div><script>${js}<\/script>`;
    return f;
  }
  function tableScreen(frame, title) {
    const status = h('b', {}, title), pass = h('button', { class: 'go', hidden: true }, `Pass the ${HERE}`);
    const stage = h('div', { class: 'stage' }, frame.el);
    frame.el.addEventListener('load', toGame);
    const bar = h('div', { class: 'bar' }, status, pass, h('button', { onclick: menu }, 'Menu'));
    show(h('div', { class: 'table' }, bar, stage));
    awake(); guard();
    return { status, pass, stage, bar };
  }
  const turnText = (players, active, over, seat) => over ? over.text || 'Game over' : active.includes(seat) ? 'Your turn' : active.length === 1 ? `${players[active[0]].name}’s turn` : 'Waiting for the others';

  // ---- hosting ----
  // camp is null for a plain game, { name } for a new campaign, or { rec, last } for one that goes on.
  async function openHost(rec, save, camp = null) {
    const pack = await Pack.parse(rec.blob);
    host = {
      since: Date.now(), pack, code: save?.code || Net.rand(5), token: save?.token || Net.rand(12), started: !!save,
      seats: save ? again(save.seats) : camp?.rec ? seatsFrom(camp.rec, camp.last, pack.meta.players.max) : [{ id: me.token, name: me.name || 'Host', local: true }],
      state: save?.state || null, history: save?.history || [], options: save?.options || camp?.rec?.options || Object.fromEntries((pack.meta.options || []).map((o) => [o.id, o.choices[0].id])),
      views: null, active: [], over: null, net: 'connecting', sending: new Set(),
      camp: camp && { rec: camp.rec || null, name: camp.name, done: !!save?.done, saved: !!save?.done },
    };
    Log.clearInbox();
    if (!PREVIEW) host.box = Net.hostRoom(host.code, host.token, {
      onlink: addLink,
      onstate: (s) => { if (host) { host.net = s; paintNet(); } },
    });
    Log.network = ''; checkNetwork();
    const mine = host, go = (f) => nearbyFirst(() => host === mine && f());
    if (save) return go(startHost);
    // On a new phone the name comes first: the seats are filled from it, or the same person would sit there twice.
    if (!me.name) askName(() => { if (camp?.rec) host.seats = seatsFrom(camp.rec, camp.last, pack.meta.players.max); go(lobby); }); else go(lobby);
  }
  // This person may have changed their name since the game was saved.
  const again = (seats) => seats.map((s) => ({ ...s, name: (s.id === me.token && me.name) || s.name, link: null }));
  // The same people usually come back, so the lobby starts with the last game's names.
  function seatsFrom(c, last, max) {
    if (last) return again(last.seats);
    const onePhone = c.table.every((p) => p.local), mine = [me.name, ...(me.was || [])].map((n) => c.table.find((p) => p.name === n)).find(Boolean), others = c.table.filter((p) => p !== mine);
    return [{ id: me.token, name: me.name || 'Host', local: true }, ...others.map(({ name }) => (onePhone ? { id: Net.rand(20), name, local: true } : { id: null, name, link: null }))].slice(0, max);
  }
  function askName(next, label = 'Continue') {
    const input = h('input', { id: 'name', maxlength: 20, autocomplete: 'nickname', value: me.name });
    show(h('form', { class: 'page', onsubmit: (e) => { e.preventDefault(); const n = cleanName(input.value); if (!n) return input.focus(); setMyName(n); if (host) host.seats[0].name = n; next(); } },
      h('h1', {}, 'What should we call you?'), h('label', { for: 'name' }, 'Your name', input), h('button', { class: 'go' }, label), h('button', { type: 'button', class: 'text', onclick: leave }, 'Back')));
    input.focus();
  }
  const players = () => host.seats.map((s, i) => ({ name: s.name, color: COLORS[i], here: !!(s.local || s.link?.opened) }));
  const netText = () => ({ up: '', connecting: 'Getting the join code ready…', down: 'No internet for the join code. Use “Join without internet”.', taken: 'This join code is busy. Go back and host again.' })[host.net] || '';
  function paintNet() { const el = document.getElementById('net'); if (el) el.textContent = netText(); }
  // Is this network fit for friends who are not in the room? Asked again when the phone changes network.
  const DISTANCE = {
    open: 'This network suits friends who are far away too. Someone on a strict network may still not get in.',
    strict: 'Friends who are far away may not get in on this network. Switch between wifi and mobile data, or have someone else with the game host it. Friends on the same wifi are fine.',
    blocked: 'This network blocks direct links, so only friends on the same wifi can join. For friends far away, switch between wifi and mobile data.',
  };
  let checks = 0;
  async function checkNetwork() {
    if (PREVIEW || !host) return;
    const mine = host, turn = ++checks, kind = await Net.check();
    if (host !== mine || turn !== checks) return;
    Log.network = kind; const el = document.getElementById('distance'); if (el) el.textContent = DISTANCE[kind] || '';
  }
  addEventListener('online', checkNetwork); navigator.connection?.addEventListener?.('change', checkNetwork);
  async function sendInvite() {
    const text = `Play ${host.pack.meta.title} with me. The code is ${host.code.toUpperCase()}.`, url = `${base()}#j-${host.code}`;
    if (!navigator.share) return copy(`${text} ${url}`);
    try { await navigator.share({ text, url }); } catch (e) { if (e.name !== 'AbortError') copy(`${text} ${url}`); }
  }
  const invite = () => [qr(`${base()}#j-${host.code}`), h('p', { class: 'code' }, host.code.toUpperCase()),
    h('p', { id: 'net', role: 'status' }, netText()),
    h('button', { onclick: sendInvite }, 'Send the invite link'),
    h('p', {}, 'For friends who are not here. Come back to this page after you send it: they can only join while it is open.'),
    h('p', { id: 'distance', role: 'status' }, DISTANCE[Log.network] || ''),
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
    const { min, max } = host.pack.meta.players, n = host.seats.length, k = host.camp;
    const away = k && host.seats.filter((s) => !s.local && !s.link?.opened).map((s) => s.name);
    const start = h('button', { class: 'go', disabled: n < min || !!away?.length, onclick: () => startHost() }, away?.length ? `Waiting for ${away.join(', ')}` : n < min ? `Waiting for ${min - n} more` : `Start with ${n} ${n === 1 ? 'player' : 'players'}`);
    show(h('div', { class: 'page wide lobby' }, h('h1', {}, host.pack.meta.title),
      k && h('p', {}, h('b', {}, k.rec?.name || k.name), h('br'), k.rec ? k.rec.title : 'A new campaign'),
      !PREVIEW && h('section', { class: 'panel' }, h('h2', {}, 'Scan to join'), h('p', {}, 'Friends in the room point their camera here.'), ...invite()),
      h('section', { class: 'panel' }, h('h2', {}, 'Players'), seatList(false),
        away?.length ? h('p', {}, 'Someone not playing today? Remove them. They can come back next game.') : null,
        n < max && h('button', { onclick: addLocal }, `Add a player on this ${HERE}`),
        !k?.rec && (host.pack.meta.options || []).map((o) => h('label', {}, o.label, h('select', { onchange: (e) => { host.options[o.id] = e.target.value; } }, o.choices.map((c) => h('option', { value: c.id, selected: host.options[o.id] === c.id }, c.label)))))),
      start, h('button', { class: 'text', onclick: leave }, 'Back to the shelf')));
  }
  function seatList(started) {
    return h('ul', { class: 'seats' }, host.seats.map((s, i) => h('li', {}, h('span', { class: 'dot', style: `background:${COLORS[i]}` }), h('span', {}, s.name),
      s.local ? h('span', { class: 'off' }, `This ${HERE}`) : !s.link?.opened && h('span', { class: 'off' }, host.camp && !started ? 'Not here yet' : s.id ? 'Disconnected' : 'Open seat'),
      s.local && h('button', { class: 'text', 'aria-label': `Rename ${s.name}`, onclick: () => renameLocal(s) }, 'Rename'),
      !started && i > 0 && h('button', { class: 'text', onclick: () => { host.seats.splice(i, 1); s.link?.send({ t: 'bye', text: 'The host removed you from the game.' }); setTimeout(() => s.link?.close(), 300); changed(); } }, 'Remove'),
      started && !s.local && s.id && !s.link?.opened && h('button', { class: 'text', onclick: (e) => { s.id = null; persist(); e.target.closest('dialog').close(); toast(`The next person to join takes over from ${s.name}.`); } }, 'Free the seat'))));
  }
  // While this is open the lobby behind it is not redrawn, so `after` does that once it closes.
  function nameDialog(title, label, value, save, after) {
    document.querySelectorAll('dialog').forEach((x) => x.close());
    const input = h('input', { id: 'pname', maxlength: 20, value, autocomplete: 'off' });
    const d = dialog(h('h2', {}, title), h('form', { style: 'display:grid;gap:14px', onsubmit: (e) => { e.preventDefault(); const n = cleanName(input.value); if (!n) return input.focus(); save(n); d.close(); } },
      h('label', { for: 'pname' }, 'Name', input), h('button', { class: 'go' }, label), h('button', { type: 'button', onclick: () => d.close() }, 'Cancel')));
    d.classList.add('naming'); d.addEventListener('close', () => after?.());
    input.focus(); input.select();
  }
  function addLocal() {
    const mine = host;
    nameDialog(`Who else is on this ${HERE}?`, 'Add player', '', (name) => { if (host.seats.length < host.pack.meta.players.max) host.seats.push({ id: Net.rand(20), name, local: true }); }, () => host === mine && changed());
  }
  function renameLocal(s) {
    const mine = host;
    nameDialog('Change name', 'Save', s.name, (n) => { s.name = n; if (s.id === me.token) setMyName(n); persist(); }, () => host === mine && changed());
  }
  // A guest who is not connected right now tells the host the new name on the way back in.
  function renameMe() {
    const g = guest;
    nameDialog('Change name', 'Save', me.name, (n) => { setMyName(n); if (g.link?.opened) g.link.send({ t: 'name', name: n }); }, () => guest === g && g.link && !g.playing && guestLobby());
  }
  const seatNames = () => host.seats.map((s) => s.name);
  function changed() {
    if (!host) return;
    const list = players();
    host.seats.forEach((s, i) => s.link?.send({ t: 'lobby', players: list, seat: i, title: host.pack.meta.title, started: host.started }));
    if (host.started) { host.frame?.send({ t: 'names', names: seatNames() }); push(); } else if (!document.querySelector('dialog[open]')) lobby();
  }

  function addLink(link) {
    const mine = host;
    link.onmessage = (m) => {
      if (host !== mine) return;
      const seat = host.seats.find((s) => s.link === link);
      if (m.t === 'hello' && !seat) return seatGuest(link, m);
      if (!seat) return;
      if (m.t === 'need') { link.send({ t: 'pack', size: host.pack.blob.size }); link.sendBlob(host.pack.blob); }
      if (m.t === 'have') { link.ready = true; if (host.started) push(); sendCopy(link); }
      if (m.t === 'name' && cleanName(m.name)) { seat.name = cleanName(m.name); persist(); changed(); }
      if (m.t === 'kept') link.kept = m.head;
      if (m.t === 'act' && host.started) host.frame?.send({ t: 'action', seat: host.seats.indexOf(seat), action: m.action });
      if (m.t === 'leave') { if (!host.started) host.seats.splice(host.seats.indexOf(seat), 1); link.close(); }
    };
    link.onclose = () => { if (host === mine && host.seats.some((s) => s.link === link)) { const s = host.seats.find((x) => x.link === link); s.link = null; if (host.started) toast(`${s.name} lost the connection`); changed(); } };
  }
  function seatGuest(link, m) {
    const id = String(m.token || '').slice(0, 40), name = cleanName(m.name) || 'Guest';
    const known = [name, ...(Array.isArray(m.was) ? m.was.slice(0, 5).map(cleanName) : [])].filter(Boolean).map((n) => n.toLowerCase()); // a campaign copy may hold an earlier name
    let s = id && host.seats.find((x) => x.id === id && !x.local);
    if (s) { const old = s.link; s.link = link; s.name = cleanName(m.name) || s.name; if (old && old !== link) old.close(); }
    else if (!host.started && (s = host.camp && known.map((n) => host.seats.find((x) => !x.id && !x.local && x.name.toLowerCase() === n)).find(Boolean))) Object.assign(s, { id, name, link });
    else if (!host.started && host.seats.length < host.pack.meta.players.max) host.seats.push(s = { id, name, link });
    else if (host.started && (s = host.seats.find((x) => !x.id && !x.local))) Object.assign(s, { id, name, link });
    else { link.send({ t: 'bye', text: host.started ? 'This game has already started and every seat is taken.' : 'This game is full.' }); return setTimeout(() => link.close(), 500); }
    link.send({ t: 'welcome', hash: host.pack.meta.hash, code: host.code });
    persist(); changed();
  }

  async function startHost() {
    const mine = host;
    session.set('hosting', host.pack.meta.id); session.set('campaign', host.camp?.rec?.id);
    host.started = true;
    // A shared phone always opens covered: after a reload, nobody knows whose hands it is in.
    host.last = host.seats.findIndex((s) => s.local); host.shown = shared() ? null : host.last;
    host.frame = await makeFrame(host.pack, (m) => host === mine && fromHostFrame(m));
    if (host !== mine) return;
    host.ui = tableScreen(host.frame, host.pack.meta.title);
    if (host.state) host.frame.send({ t: 'restore', state: host.state, names: seatNames() });
    else host.frame.send({ t: 'start', players: players().map(({ name, color }) => ({ name, color })), options: host.options, ...(host.camp && { schema: host.pack.meta.schema, campaign: host.camp.rec ? { c: host.camp.rec.c, schema: host.camp.rec.schema } : {} }) });
    changed();
  }
  function fromHostFrame(m) {
    const k = host.camp, meta = host.pack.meta;
    if (m.t === 'sync') {
      if (m.sealed || k?.done) host.history = [];
      else if (host.state && !host.undoing && !m.renamed && JSON.stringify(host.state) !== JSON.stringify(m.state)) host.history = [...host.history, host.state].slice(-15);
      if (!m.renamed) host.undoing = false;
      Object.assign(host, { state: m.state, views: m.views, active: m.active, over: m.over });
      persist(); push();
      if (k && !m.over) k.asked = false;
      else if (k?.done) nextButton();
      else if (k && !k.asked) { k.asked = true; host.frame.send({ t: 'finish' }); }
    } else if (m.t === 'campaign') {
      const now = { c: m.c, title: m.title, schema: meta.schema, pack: meta.version };
      if (!k.rec) { k.rec = Campaign.start({ ...now, game: meta.id, gameTitle: meta.title, name: k.name, options: host.options }); session.set('campaign', k.rec.id); navigator.storage?.persist?.(); }
      else if (k.rec.schema !== meta.schema) k.rec = Campaign.update(k.rec, now);
      else return;
      writeCampaign();
    } else if (m.t === 'finished') { if (host.over && !k.done) finishGame(m); }
    else if (m.t === 'drawn') { if (host.reveal && m.id === host.reveal) { host.reveal = 0; uncover(); } }
    else if (m.t === 'act' && host.shown !== null) host.frame.send({ t: 'action', seat: host.shown, action: m.action });
    else if (m.t === 'refused') { const s = host.seats[m.seat]; s?.local ? host.frame.send({ t: 'toast', text: m.text }) : s?.link?.send({ t: 'refused', text: m.text }); }
  }
  // ---- between two games of a campaign ----
  const writeCampaign = () => { const k = host.camp, rec = k.rec; return writes = writes.then(() => Store.put('campaigns', rec.id, rec)).then(() => { k.saved = true; }, () => { k.saved = false; toast(`This ${HERE} could not save the campaign.`); }); };
  // The one moment a campaign changes. If the write fails, the finished sitting stays as it was and can be finished again.
  async function finishGame(m) {
    const mine = host, k = host.camp, { meta } = host.pack;
    k.rec = Campaign.finish(k.rec, { c: m.c, title: m.title, over: m.over, schema: meta.schema, pack: meta.version, table: host.seats.map((s) => ({ name: s.name, local: !!s.local })), text: host.over.text || 'Game over' });
    Object.assign(k, { done: true, saved: false }); host.history = [];
    await writeCampaign();
    if (host !== mine) return;
    persist(); host.seats.forEach((s) => sendCopy(s.link, true)); nextButton();
  }
  // Nothing goes out before the first change: a campaign nobody has played needs no copy.
  function sendCopy(link, fresh = false) { const c = host.camp?.rec; if (c && c.line.length > 1 && link?.ready) link.sendBig({ t: 'campaign', rec: c, fresh }); }
  function nextButton() {
    const { bar } = host.ui; if (bar.querySelector('.next')) return;
    bar.lastChild.before(h('button', { class: 'go next', onclick: nextDialog }, host.camp.rec.over ? 'Campaign' : 'Next game'));
  }
  function nextDialog() {
    const { rec, saved } = host.camp, others = host.seats.filter((s) => s.link && s.link.kept === Campaign.head(rec)).map((s) => s.name);
    const d = dialog(h('h2', {}, rec.name), h('p', {}, rec.over ? `The campaign is finished. ${rec.over}` : `Game ${rec.played} is finished. Next: ${rec.title}.`),
      h('p', {}, saved ? `The campaign is saved on this ${HERE}${others.length ? `, with a copy on the phone of ${others.join(' and ')}` : ''}.` : `This ${HERE} could not save the campaign. Save a copy now, or the last game is lost.`),
      !rec.over && h('button', { class: 'go', onclick: () => { d.close(); toLobby(); } }, 'Play the next game'),
      h('button', { onclick: () => saveCopy(rec) }, 'Save a copy'), h('button', { onclick: () => d.close() }, 'Back to the table'));
  }
  // Everyone stays connected and lands in the lobby together.
  function toLobby() {
    clearTimeout(host.linger); host.frame?.end();
    Object.assign(host, { started: false, state: null, history: [], views: null, active: [], over: null, frame: null, ui: null, linger: 0, reveal: 0, peek: false });
    Object.assign(host.camp, { done: false, asked: false });
    session.set('hosting', null);
    show(); changed();
  }
  function restartGame() {
    const n = host.camp.rec.played + 1;
    confirm(`Play game ${n} again from its start?`, 'Everything that happened in this game is undone. The campaign’s history will say so.', 'Start it again', () => {
      host.camp.rec = Campaign.note(host.camp.rec, `Game ${n} started again`);
      writeCampaign(); const sit = { ...record(), done: true };
      writes = writes.then(() => Store.put('sittings', sit.campaign, sit)).catch(() => {});
      toLobby();
    });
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
  // Under the cover the last hand is still drawn, so no key may reach it.
  const uncover = () => { document.querySelectorAll('.cover').forEach((c) => c.remove()); if (host?.frame) { host.frame.el.inert = false; toGame(); } };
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
    uncover(); host.frame.el.inert = true;
    const as = (i, go) => h('button', { class: go ? 'go' : '', onclick: () => reveal(i) }, `I’m ${list[i].name}`);
    const rest = locals().filter((i) => i !== next);
    host.ui.stage.append(h('div', { class: 'cover' },
      h('h1', {}, next === undefined ? turnText(list, host.active, null, -1) : `Pass the ${HERE} to ${list[next].name}`),
      next !== undefined && as(next, true),
      h('p', {}, next === undefined ? 'Hands are hidden. Look at yours while you wait:' : 'Or look at your own hand:'),
      h('div', { class: 'row' }, rest.map((i) => as(i)))));
  }
  let writes = Promise.resolve();
  function record() {
    const { pack, code, token, seats, state, history, options, camp } = host;
    return { game: pack.meta.id, code, token, state, history, options, seats: seats.map(({ id, name, local }) => ({ id, name, local })), at: Date.now(),
      ...(camp && { campaign: camp.rec.id, head: Campaign.head(camp.rec), schema: pack.meta.schema, done: camp.done }) };
  }
  function persist() {
    if (!host?.started || !host.state || (host.camp?.done && !host.camp.saved)) return;
    const rec = record(), [store, key] = host.camp ? ['sittings', rec.campaign] : ['saves', rec.game];
    writes = writes.then(() => Store.put(store, key, rec)).catch(() => toast(`This ${HERE} could not save the game.`));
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
    body.append(h('p', {}, '1. Your friend scans this with their camera.'), qr(`${base()}#o-${off.code}`), h('p', {}, `2. Their phone shows a reply code. Point this ${HERE} at it.`),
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
    show(h('form', { class: 'page', onsubmit: (e) => { e.preventDefault(); const c = input.value.trim().toLowerCase(), n = cleanName(name.value); if (!n) return name.focus(); if (c.length !== 5) { toast('The join code has 5 characters.'); return input.focus(); } setMyName(n); nearbyFirst(() => join(c)); } },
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
      show(h('div', { class: 'page' }, h('h1', {}, 'Could not join'), h('p', {}, e.message), e.fix && h('p', { id: 'fix' }, e.fix), nearbyButton(Log.last(), () => { guest = null; join(code); }), h('button', { class: Log.canAsk() ? '' : 'go', onclick: () => { guest = null; join(code); } }, 'Try again'), reportButton(), h('button', { class: 'text', onclick: leave }, 'Back to the shelf')));
      // Knowing which phone has the strict network says who should switch.
      const t = Log.last(), fix = document.getElementById('fix');
      if (t && fix && Log.explain(t).id === 'APART') { Log.network = await Net.check(); fix.textContent = Log.explain(t).fix; }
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
      else if (m.t === 'lobby') { g.players = m.players; g.title = m.title; g.seat = m.seat;
        if (g.playing && !m.started) { g.frame?.end(); g.playing = false; g.framing = g.frame = g.ui = null; show(); } // the host is setting up the next game
        if (!g.playing) guestLobby();
      } else if (m.t === 'campaign') keepGuestCopy(link, m);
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
    link.send({ t: 'hello', token: me.token, name: me.name, was: me.was });
  }
  function guestLobby() {
    const g = guest;
    if (document.querySelector('.naming[open]')) return;
    show(h('div', { class: 'page' }, h('h1', {}, g.title || 'Joining…'), h('p', {}, g.size ? 'Getting the game from the host.' : 'You’re in. The host will start the game.'),
      g.size ? h('progress', { id: 'load', max: 1, value: 0 }) : null,
      h('section', { class: 'panel' }, h('h2', {}, 'Players'), h('ul', { class: 'seats' }, (g.players || []).map((p, i) => h('li', {}, h('span', { class: 'dot', style: `background:${p.color}` }), h('span', {}, p.name), i === g.seat && [h('span', { class: 'off' }, 'You'), h('button', { class: 'text', 'aria-label': `Rename ${p.name}`, onclick: renameMe }, 'Rename')])))),
      h('button', { class: 'text', onclick: leave }, 'Leave')));
  }
  async function guestTable() {
    const g = guest;
    if (!g.framing) {
      const run = g.framing = {};
      const f = await makeFrame(g.pack, (m) => { if (m.t !== 'act') return; g.link?.opened ? g.link.send({ t: 'act', action: m.action }) : g.frame.send({ t: 'toast', text: 'Reconnecting to the host. Try again in a moment.' }); });
      if (guest !== g || g.framing !== run) return f.end();
      g.frame = f; g.ui = tableScreen(g.frame, g.title);
    }
    if (!g.ui) return;
    const m = g.last;
    g.ui.status.textContent = turnText(m.players, m.active, m.over, m.seat);
    g.frame.send({ ...m, t: 'show' });
  }

  // ---- mouse and keyboard ----
  // The game's frame sends the keys that are the app's. The page hears them itself when the frame does not have the focus.
  const playing = () => !!(host?.started || guest?.playing) && !!document.querySelector('.table');
  function undo() {
    if (!host?.history.length) return host && toast('There is nothing to undo.');
    host.undoing = true; host.state = host.history.pop(); host.frame.send({ t: 'restore', state: host.state, names: seatNames() }); toast('Took back the last move');
  }
  const canFull = document.fullscreenEnabled;
  const full = () => { if (canFull) document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => {}); };
  function press(k) {
    if (!playing() || document.querySelector('dialog[open]')) return;
    if (k === 'menu') menu(); else if (k === 'undo') undo(); else if (k === 'full') full(); else if (k === 'help') keysDialog(); else if (k === 'rules' && hasRules(host || guest)) rulesDialog(host || guest);
  }
  function keysDialog() {
    const line = (k, t) => [h('dt', {}, k), h('dd', {}, t)];
    const d = dialog(h('h2', {}, 'Mouse and keyboard'),
      h('dl', { class: 'keys' }, line('Click', 'Choose'), line('Right click', 'Look closer'), line('Wheel', 'Zoom the board'), line('Drag', 'Move the board'),
        line('Arrows', 'Go from one thing to the next'), line('Enter', 'Press it'), line('I', 'Look closer at it'), line('W A S D', 'Move the board'), line('+ and -', 'Zoom'), line('0', 'See the whole board'),
        line('Esc', 'Close, or open the menu'), hasRules(host || guest) && line('R', 'Rules'), host && line('Ctrl Z', 'Undo the last move'), canFull && line('F', 'Full screen'), line('?', 'This list')),
      h('button', { class: 'go', onclick: () => d.close() }, 'Close'));
  }
  addEventListener('keydown', (e) => {
    const box = [...document.querySelectorAll('dialog[open]')].pop() || document.querySelector('.cover'), typing = e.target.matches?.('input, select, textarea');
    if (e.repeat && e.key === 'Enter' && !typing) return e.preventDefault();
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (box && step && !typing) {
      const all = [...box.querySelectorAll('button:not(:disabled), select, input')], at = all.indexOf(document.activeElement);
      e.preventDefault(); all[at < 0 ? (step > 0 ? 0 : all.length - 1) : (at + step + all.length) % all.length]?.focus(); return;
    }
    if (typing || !playing() || document.querySelector('dialog[open]')) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z' && !e.shiftKey) { e.preventDefault(); return press('undo'); }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const app = { escape: 'menu', m: 'menu', r: 'rules', f: 'full', '?': 'help' }[k];
    if (app) press(app); else if (step) toGame();
  });
  // A pack dropped on the shelf is added, as from the button.
  addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
  addEventListener('drop', (e) => { const f = e.dataTransfer?.files[0]; if (!f) return; e.preventDefault(); if (!host && !guest) importFile(f); });

  // ---- menu ----
  const hasRules = (s) => !!(s.pack?.files['rules.html'] || s.frame?.rules);
  // The rules run no scripts. They count as this page's own only so that Esc is heard while they have the focus.
  async function rulesDialog(s) {
    const x = dialog(h('h2', {}, 'Rules'), h('iframe', { sandbox: 'allow-same-origin', title: 'Rules', onload: (e) => { e.target.contentDocument?.addEventListener('keydown', (k) => k.key === 'Escape' && x.close()); e.target.focus(); }, srcdoc: `<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>body{font:17px/1.55 system-ui;margin:18px;color:#2a1a3a}h1,h2{line-height:1.15}</style>${await rulesNow(s)}` }), h('button', { autofocus: true, onclick: () => x.close() }, 'Close'));
    x.classList.add('read');
  }
  function menu() {
    const s = host || guest; if (!s) return;
    const k = host?.camp;
    const d = dialog(h('h2', {}, s.pack.meta.title), host && seatList(true),
      host && !PREVIEW && h('button', { onclick: () => { d.close(); const x = dialog(h('h2', {}, 'Scan to join'), ...invite(), h('button', { onclick: () => x.close() }, 'Close')); } }, 'Show the join code'),
      host && h('button', { disabled: !host.history.length, onclick: () => { d.close(); undo(); } }, 'Undo the last move'),
      k?.done && h('button', { onclick: () => { d.close(); nextDialog(); } }, 'Campaign'),
      k?.rec && !k.done && h('button', { onclick: () => { d.close(); restartGame(); } }, 'Play this game again from its start'),
      guest && h('button', { onclick: renameMe }, 'Change my name'),
      hasRules(s) && h('button', { onclick: () => { d.close(); rulesDialog(s); } }, 'Read the rules'),
      HERE === 'computer' && h('button', { onclick: () => { d.close(); keysDialog(); } }, 'Mouse and keyboard'),
      canFull && HERE === 'computer' && h('button', { onclick: () => { d.close(); full(); } }, document.fullscreenElement ? 'Leave full screen' : 'Full screen'),
      h('button', { onclick: () => { d.close(); leave(); } }, host ? 'Save and go to the shelf' : 'Leave the game'),
      h('button', { class: 'go', onclick: () => d.close() }, 'Back to the game'));
  }
  // Rules that grow come from the game itself, for what this phone may know.
  function rulesNow(s) {
    const file = async () => (await s.pack.files['rules.html']?.text()) || '';
    const view = s === host ? host.views?.[host.shown ?? locals()[0]] : s.last?.view;
    if (!s.frame?.rules || !view) return file();
    return new Promise((res) => { s.frame.onrules = res; s.frame.send({ t: 'rules', view }); setTimeout(() => res(file()), 3000); });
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
    if (was && session.get('campaign')) {
      const id = session.get('campaign');
      const [p, c, sit] = await Promise.all([Store.get('packs', was), Store.get('campaigns', id), Store.get('sittings', id)]).catch(() => []);
      if (p && c && current(c, sit) && sit.schema === p.meta.schema) return openHost(p, sit, { rec: c });
      session.set('hosting', null);
    } else if (was) {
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
