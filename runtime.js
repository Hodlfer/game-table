// Runs inside a sandboxed frame with no network and no access to the app's storage.
// The game module calls defineGame({...}); see docs/GAME_API.md.
(() => {
  let G, state, urls = {}, texts = {}, shown = null;
  const post = (m) => parent.postMessage(m, '*');
  const clone = (x) => JSON.parse(JSON.stringify(x));
  window.defineGame = (g) => { G = g; };

  const random = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
  const ctx = {
    random,
    int: (n) => Math.floor(random() * n),
    shuffle: (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; },
    data: (name) => JSON.parse(texts[name]),
  };

  // ---- kit: what game modules use to draw ----
  const h = (tag, props = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'style' && typeof v === 'object') for (const [p, x] of Object.entries(v)) p.startsWith('--') ? el.style.setProperty(p, x) : (el.style[p] = x);
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    if (el.getAttribute('role') === 'button' && tag !== 'button' && !el.hasAttribute('tabindex')) el.tabIndex = 0; // so that the keyboard reaches it
    el.append(...kids.flat(9).filter((k) => k != null && k !== false));
    return el;
  };
  const img = (name, props = {}) => h('img', { src: urls[name], draggable: 'false', alt: '', ...props });

  let toastT;
  const toast = (text) => {
    let t = document.getElementById('kit-toast');
    if (!t) document.body.append(t = h('div', { id: 'kit-toast', role: 'status' }));
    t.textContent = text; t.classList.add('on');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3200);
  };
  const sheet = (...content) => {
    document.getElementById('kit-sheet')?.remove();
    const close = () => d.remove();
    const d = h('div', { id: 'kit-sheet', onclick: (e) => e.target === d && close() },
      h('div', { class: 'kit-panel' }, ...content, h('button', { class: 'kit-close', onclick: close }, 'Close')));
    document.body.append(d);
    return close;
  };
  // Full-screen look at one image, with pinch zoom.
  const inspect = (name) => {
    const im = img(name);
    const d = h('div', { id: 'kit-inspect' });
    document.body.append(d);
    im.decode().catch(() => {}).then(() => {
      const s = surface(null, im.naturalWidth, im.naturalHeight); s.layer.append(im); d.append(s.el);
      d.append(h('button', { class: 'kit-close', onclick: () => d.remove() }, 'Close'));
    });
  };
  // Tap runs `tap`; press and hold runs `hold`, and so does a right click. From the keyboard they are Enter and I.
  const pressed = new WeakMap();
  const press = (el, { tap, hold }) => {
    let t, held, x, y;
    pressed.set(el, { tap, hold });
    if (!/^(BUTTON|A)$/.test(el.tagName) && !el.matches(BOARD)) el.tabIndex = 0;
    el.addEventListener('pointerdown', (e) => { held = false; x = e.clientX; y = e.clientY; if (hold && e.button === 0) t = setTimeout(() => { held = true; hold(); }, 420); });
    el.addEventListener('pointermove', (e) => { if (Math.hypot(e.clientX - x, e.clientY - y) > 9) clearTimeout(t); });
    for (const n of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(n, () => clearTimeout(t));
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); clearTimeout(t); if (hold && !held && pointer !== 'touch') hold(); });
    el.addEventListener('click', (e) => { if (held && e.detail) { e.stopPropagation(); return; } tap?.(e); });
    return el;
  };
  // Pan and pinch-zoom area of a fixed logical size. Position survives re-renders by key.
  const views = {};
  const surface = (key, w, hgt) => {
    const v = (key && views[key]) || { x: 0, y: 0, k: 1, fit: true };
    if (key) views[key] = v;
    const layer = h('div', { class: 'kit-layer', style: { width: w + 'px', height: hgt + 'px' } });
    const el = h('div', { class: 'kit-surface' }, layer);
    let base = 1;
    const paint = () => {
      const W = el.clientWidth, H = el.clientHeight; if (!W || !H) return;
      base = Math.min(W / w, H / hgt);
      if (v.k <= 1.01) { v.k = 1; v.fit = true; }
      const s = base * v.k, cw = w * s, ch = hgt * s;
      const lim = (p, size, box) => (size <= box ? (box - size) / 2 : Math.min(0, Math.max(box - size, p)));
      v.x = lim(v.x, cw, W); v.y = lim(v.y, ch, H);
      layer.style.transform = `translate(${v.x}px,${v.y}px) scale(${s})`;
    };
    new ResizeObserver(paint).observe(el);
    const zoom = (cx, cy, f) => { const k = Math.min(6, Math.max(1, v.k * f)); f = k / v.k; v.x = cx - (cx - v.x) * f; v.y = cy - (cy - v.y) * f; v.k = k; paint(); };
    const pts = new Map(); let moved = 0, dist = 0;
    const at = (e) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    el.addEventListener('pointerdown', (e) => { if (!pts.size) moved = 0; pts.set(e.pointerId, at(e)); dist = 0; });
    const move = (e) => {
      const p = pts.get(e.pointerId); if (!p) return;
      const q = at(e);
      if (pts.size === 1) { v.x += q[0] - p[0]; v.y += q[1] - p[1]; moved += Math.hypot(q[0] - p[0], q[1] - p[1]); pts.set(e.pointerId, q); if (moved > 9) paint(); return; }
      pts.set(e.pointerId, q);
      const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (dist) zoom((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, d / dist);
      dist = d; moved = 99;
    };
    const up = (e) => { pts.delete(e.pointerId); dist = 0; };
    // Listeners sit on the element; capture starts only once a drag is real, so taps still reach pieces.
    el.addEventListener('pointermove', (e) => { move(e); if (moved > 9 && pts.has(e.pointerId) && !el.hasPointerCapture(e.pointerId)) try { el.setPointerCapture(e.pointerId); } catch {} });
    for (const n of ['pointerup', 'pointercancel']) el.addEventListener(n, up);
    el.addEventListener('pointerleave', (e) => { if (!el.hasPointerCapture(e.pointerId)) up(e); });
    el.addEventListener('click', (e) => { if (moved > 9) { e.stopPropagation(); e.preventDefault(); } }, true);
    el.addEventListener('wheel', (e) => { e.preventDefault(); zoom(...at(e), e.deltaY < 0 ? 1.15 : 1 / 1.15); }, { passive: false }); // one step; see "mouse" below
    return { el, layer };
  };
  // Full-screen reader for story cards and new rules. It is up for as long as render keeps calling it,
  // so the game's state opens and closes it on every phone. The page survives re-renders by key.
  const pagesAt = {};
  const story = (pages, { key, done, label = 'Continue', wait = 'Waiting for the others' }) => {
    document.getElementById('kit-story')?.remove();
    const d = h('div', { id: 'kit-story', role: 'dialog', 'aria-modal': 'true' });
    const turn = (to) => {
      const at = pagesAt[key] = Math.min(Math.max(to, 0), pages.length - 1), p = pages[at], last = at === pages.length - 1;
      d.replaceChildren(
        h('div', { class: 'kit-page' }, p.img && img(p.img), p.title && h('h2', {}, p.title), [].concat(p.text || []).map((t) => h('p', {}, t))),
        h('div', { class: 'kit-turn' }, pages.length > 1 && h('button', { disabled: !at, onclick: () => turn(at - 1) }, 'Back'),
          pages.length > 1 && h('span', {}, `${at + 1} of ${pages.length}`),
          !last ? h('button', { class: 'go', onclick: () => turn(at + 1) }, 'Next') : done ? h('button', { class: 'go', onclick: done }, label) : h('p', {}, wait)));
    };
    turn(pagesAt[key] || 0);
    document.body.append(d);
  };
  // ---- mouse ----
  // A board is a kit surface, or a game's own pan-and-zoom element: class "map" with a "world" inside, which
  // answers to the same wheel and pointer events. Keys and the wheel drive both kinds through those events.
  const BOARD = '.kit-surface, .map:has(> .world)', LAYERS = '#kit-sheet, #kit-inspect, #kit-story';
  let pointer = '', spun = 0;
  addEventListener('pointerdown', (e) => { if (e.isTrusted) { pointer = e.pointerType; byKey = false; stopDrive(); } }, true);
  const turnWheel = (el, x, y, up) => el.dispatchEvent(new WheelEvent('wheel', { deltaY: up ? -1 : 1, clientX: x, clientY: y, cancelable: true }));
  // A trackpad sends dozens of tiny turns where a mouse sends one, so turns are added up into even steps.
  addEventListener('wheel', (e) => {
    if (!e.isTrusted) return;
    const d = e.deltaY * (e.deltaMode ? 33 : 1) * (e.ctrlKey ? 8 : 1), el = e.target.closest?.(BOARD);
    if (el) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (spun * d < 0) spun = 0;
      for (spun += d; Math.abs(spun) >= 60; spun -= Math.sign(spun) * Math.min(Math.abs(spun), 100)) turnWheel(el, e.clientX, e.clientY, spun < 0);
      return;
    }
    if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    // Over a strip that only runs sideways, such as a hand of cards, the wheel moves it sideways.
    for (let x = e.target; x && x !== document.body; x = x.parentElement) {
      const o = getComputedStyle(x), can = (v) => v === 'auto' || v === 'scroll';
      if (can(o.overflowY) && x.scrollHeight > x.clientHeight + 1) return;
      if (can(o.overflowX) && x.scrollWidth > x.clientWidth + 1) { const was = x.scrollLeft; x.scrollLeft += d; if (x.scrollLeft !== was) e.preventDefault(); return; }
    }
  }, { capture: true, passive: false });
  // The browser's own menu swallows the end of a right click, which would leave the board stuck to the mouse.
  addEventListener('contextmenu', (e) => { const el = e.target.closest?.(BOARD); if (!el) return; e.preventDefault(); if (pointer === 'mouse') el.dispatchEvent(new PointerEvent('pointerup', { pointerId: e.pointerId ?? 1 })); });

  // ---- keyboard ----
  // Arrows walk between everything that can be pressed, Enter presses it, I looks closer, WASD and +, -, 0 move the board.
  // Games redraw after every change, so what had the focus is found again by its label, or else by its place.
  let byKey = false, mark = null, opener = null;
  const layer = () => [...document.querySelectorAll(LAYERS)].pop() || document.querySelector('#root .finale button, #root .veil button')?.closest('.finale, .veil') || document.getElementById('root');
  const middle = (el) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
  const label = (el) => el.getAttribute('aria-label') || el.textContent.trim();
  const stops = () => [...layer().querySelectorAll('button:not(:disabled), a[href], input, select, textarea, summary, [tabindex="0"]')].filter((el) => (!el.checkVisibility || el.checkVisibility({ visibilityProperty: true })) && el.getBoundingClientRect().width);
  const remember = (el) => { if (el && el !== document.body && document.getElementById('root').contains(el)) mark = { text: label(el), at: middle(el) }; };
  const board = () => [...layer().querySelectorAll(BOARD)].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
  // Moving the board is a drag made by hand: down, moves, up, and a tap on nothing so that the next click counts.
  const drag = (el, type, x, y, pointerId = 987) => el.dispatchEvent(new PointerEvent(type, { pointerId, clientX: x, clientY: y }));
  const drop = (el, x, y) => { drag(el, 'pointerup', x, y); drag(el, 'pointerdown', 0, 0, 988); drag(el, 'pointerup', 0, 0, 988); };
  function reveal(el) {
    const b = el.closest(BOARD); if (!b || b === el) return;
    b.scrollLeft = b.scrollTop = 0;
    const [x, y] = middle(el), r = b.getBoundingClientRect(), m = 50, by = (p, lo, hi) => (p < lo + m ? lo + m - p : p > hi - m ? hi - m - p : 0), dx = by(x, r.left, r.right), dy = by(y, r.top, r.bottom);
    if (Math.abs(dx) + Math.abs(dy) < 10) return;
    drag(b, 'pointerdown', x, y); drag(b, 'pointermove', x + dx, y + dy); drop(b, x + dx, y + dy);
  }
  const focus = (el) => { el.focus({ preventScroll: true }); if (!el.closest(BOARD)) el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); };
  addEventListener('focusin', (e) => { if (byKey) reveal(e.target); remember(e.target); });
  addEventListener('scroll', (e) => { const el = e.target; if (el.matches?.(BOARD) && (el.scrollLeft || el.scrollTop)) { el.scrollLeft = el.scrollTop = 0; if (byKey) reveal(document.activeElement); } }, true);
  const near = (at) => (a, b) => { const d = (el) => { const [x, y] = middle(el); return Math.hypot(x - at[0], y - at[1]); }; return d(a) - d(b); };
  let top = null;
  new MutationObserver(() => {
    const now = [...document.querySelectorAll(LAYERS)].pop() || null, root = document.getElementById('root');
    root.inert = !!now; // nothing under an open panel takes keys
    if (now !== top) {
      if (now && !top) opener = mark;
      if (!now) mark = opener || mark;
      top = now;
      if (now && byKey) { const go = now.querySelector('.kit-turn .go'), box = now.querySelector('.kit-panel') || now; if (go) go.focus(); else { box.tabIndex = -1; box.focus({ preventScroll: true }); } return; }
    }
    if (!byKey || !mark || now || document.activeElement !== document.body) return;
    const all = stops().sort(near(mark.at)), same = all.find((el) => label(el) === mark.text), next = same || (all[0] && Math.hypot(middle(all[0])[0] - mark.at[0], middle(all[0])[1] - mark.at[1]) < 160 && all[0]);
    if (next) focus(next);
  }).observe(document.body, { childList: true, subtree: true });

  const scroller = (el) => { for (let x = el; x && x !== document.body; x = x.parentElement) if (x.scrollHeight > x.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(x).overflowY)) return x; return layer().querySelector('.kit-panel, .kit-page'); };
  function walk(dx, dy) {
    const all = stops(), on = document.activeElement, from = all.includes(on) && on, at = from ? middle(from) : top ? null : mark?.at;
    const box = scroller(from || top || document.body), scroll = () => { if (!box || !dy) return false; const was = box.scrollTop; box.scrollTop += dy * 110; return box.scrollTop !== was; };
    if (!at) { if (top && scroll()) return; const first = all.find((el) => el.matches('.go')) || all[0]; if (first) focus(first); return; }
    // The nearest thing that way, where straying sideways counts double.
    let best, least = Infinity;
    for (const el of all) {
      if (el === from) continue;
      const r = el.getBoundingClientRect(), a = from ? from.getBoundingClientRect() : { left: at[0], right: at[0], top: at[1], bottom: at[1] }, [x, y] = middle(el);
      const ahead = (x - at[0]) * dx + (y - at[1]) * dy, gap = dx ? Math.max(0, dx > 0 ? r.left - a.right : a.left - r.right) : Math.max(0, dy > 0 ? r.top - a.bottom : a.top - r.bottom);
      const aside = dx ? Math.max(0, r.top - a.bottom + 1, a.top - r.bottom + 1) : Math.max(0, r.left - a.right + 1, a.left - r.right + 1);
      if (ahead < 4 || (aside > 0 && gap === 0 && aside > ahead)) continue;
      const cost = gap + aside * 2 + (dx ? Math.abs(y - at[1]) : Math.abs(x - at[0])) * 0.3 + ahead * 0.1;
      if (cost < least) { least = cost; best = el; }
    }
    // Far text in a panel is read on the way to the next button.
    if (best && box?.contains(best)) { const r = best.getBoundingClientRect(), b = box.getBoundingClientRect(); if ((dy > 0 ? r.top - b.bottom : dy < 0 ? b.top - r.bottom : 0) > 40 && scroll()) return; }
    if (best) focus(best); else scroll();
  }

  const held = new Set(), WAY = { w: [0, 1], a: [1, 0], s: [0, -1], d: [-1, 0] };
  let drive = null;
  function stopDrive() { held.clear(); if (drive) { cancelAnimationFrame(drive.raf); if (drive.el.isConnected) drop(drive.el, drive.x, drive.y); drive = null; } }
  function step(now) {
    const el = board(); if (!el || !held.size) return stopDrive();
    if (drive.el !== el) { Object.assign(drive, { el, x: 0, y: 0 }); drag(el, 'pointerdown', 0, 0); }
    const by = Math.min(40, now - (drive.last ?? now - 16)) * 0.9; drive.last = now;
    for (const k of held) { drive.x += WAY[k][0] * by; drive.y += WAY[k][1] * by; }
    drag(el, 'pointermove', drive.x, drive.y); drive.raf = requestAnimationFrame(step);
  }
  const zoomBoard = (up, times) => { const el = board(); if (el) for (let i = 0; i < times; i++) turnWheel(el, ...middle(el), up); };
  const ARROW = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const APP = { m: 'menu', r: 'rules', f: 'full', '?': 'help' };
  function key(e) {
    const on = document.activeElement, k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (e.defaultPrevented || e.isComposing) return;
    if ((e.ctrlKey || e.metaKey) && k === 'z' && !e.shiftKey && !on.matches('input, textarea')) { e.preventDefault(); if (!e.repeat) post({ t: 'key', key: 'undo' }); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (k === 'Escape') {
      if (top && top.id !== 'kit-story') top.querySelector('.kit-close')?.click(); else post({ t: 'key', key: 'menu' });
      return;
    }
    if (on.matches('input, select, textarea')) return;
    byKey = true;
    if (k === 'Enter' || k === ' ') {
      if (e.repeat) return e.preventDefault(); // one press, one move
      remember(on);
      const p = pressed.get(on); if (on.matches('button, a, summary')) return;
      if (p?.tap) { e.preventDefault(); p.tap(e); } else if (on instanceof HTMLElement && on.getAttribute('role') === 'button') { e.preventDefault(); on.click(); }
      return;
    }
    if (ARROW[k]) { e.preventDefault(); return walk(...ARROW[k]); }
    if (WAY[k]) { if (!e.repeat) { held.add(k); if (!drive) { drive = {}; drive.raf = requestAnimationFrame(step); } } return; }
    if (k === '+' || k === '=') return zoomBoard(true, 2);
    if (k === '-') return zoomBoard(false, 2);
    if (k === '0') return zoomBoard(false, 24);
    if (e.repeat) return;
    if (k === 'i') return pressed.get(on)?.hold?.();
    if (APP[k]) post({ t: 'key', key: APP[k] });
  }
  addEventListener('keydown', key);
  addEventListener('keyup', (e) => { held.delete(e.key.toLowerCase()); });
  addEventListener('blur', () => stopDrive());

  const kit = { h, img, toast, sheet, inspect, press, surface, story, url: (n) => urls[n], data: ctx.data };

  // Players can change their names during a game. Games keep them in arrays called `names`, one for each seat.
  // Lines already written, such as a log, keep the name of their time.
  function rename(names) {
    const was = state.players.map((p) => p.name);
    if (!names || names.length !== was.length || names.every((n, i) => n === was[i])) return false;
    const walk = (x) => {
      if (!x || typeof x !== 'object') return;
      for (const [k, v] of Object.entries(x)) {
        if (k === 'names' && Array.isArray(v) && v.length === was.length && v.every((n, i) => n === was[i])) x[k] = [...names]; else walk(v);
      }
    };
    walk(state.g);
    state.players = state.players.map((p, i) => ({ ...p, name: names[i] }));
    return true;
  }
  function sync(sealed, renamed) {
    const n = state.players.length, out = {};
    for (let s = 0; s < n; s++) out[s] = clone(G.view(state.g, s));
    const over = G.over?.(state.g) || null;
    post({ t: 'sync', state, views: out, active: over ? [] : G.active(state.g), over, sealed, renamed });
  }
  const on = {
    async init(m) {
      for (const [name, blob] of Object.entries(m.files)) {
        if (/\.(json|js|css)$/.test(name)) texts[name] = await blob.text();
        else urls[name] = URL.createObjectURL(blob);
      }
      if (texts['game.css']) document.head.append(h('style', {}, texts['game.css']));
      document.body.append(h('script', {}, texts['game.js']));
      if (!G) throw new Error('This pack has no playable game in it.');
      post({ t: 'ready', rules: !!G.rules });
    },
    // m.campaign is { c, schema } as saved, or {} for a new one. m.schema is the shape this pack works with.
    start(m) {
      const options = m.options || {};
      let campaign;
      if (m.campaign) {
        campaign = clone(m.campaign.c ?? G.campaign.start({ ...ctx, options }));
        if (m.campaign.c && m.campaign.schema < m.schema) campaign = clone(G.campaign.migrate(campaign, m.campaign.schema));
      }
      state = { players: m.players, g: clone(G.setup({ ...ctx, players: m.players, options, ...(campaign && { campaign: clone(campaign) }) })) };
      if (campaign) post({ t: 'campaign', c: campaign, title: G.campaign.title(campaign) });
      sync();
    },
    // The app asks once per finished game, and keeps the answer.
    finish() {
      const c = clone(G.campaign.finish(clone(state.g), ctx));
      post({ t: 'finished', c, title: G.campaign.title(c), over: G.campaign.over?.(c)?.text || null });
    },
    rules(m) { post({ t: 'rules', html: String(G.rules(m.view, { data: ctx.data })) }); },
    restore(m) { state = m.state; rename(m.names); sync(); },
    names(m) { if (state && rename(m.names)) sync(false, true); },
    action(m) {
      let sealed = false;
      try {
        const next = clone(state.g);
        const r = G.move(next, m.seat, m.action, { ...ctx, seal() { sealed = true; } });
        state = { ...state, g: r || next };
      } catch (e) { return post({ t: 'refused', seat: m.seat, text: e.message }); }
      sync(sealed);
    },
    show(m) {
      document.querySelectorAll('#kit-sheet, #kit-story').forEach((x) => x.remove());
      const root = document.getElementById('root');
      const prev = shown; shown = m;
      // A shared phone changing hands: nothing the last player had open may stay up.
      if (prev && prev.seat !== m.seat) mark = opener = null;
      if (prev && prev.seat !== m.seat) document.querySelectorAll('#kit-inspect, #kit-toast').forEach((x) => x.remove());
      const el = G.render({ ...m, prev: prev && prev.seat === m.seat ? prev.view : null, kit, act: (action) => post({ t: 'act', action }), mine: m.active.includes(m.seat) });
      root.replaceChildren(el);
      if (m.id) requestAnimationFrame(() => requestAnimationFrame(() => post({ t: 'drawn', id: m.id })));
    },
    toast(m) { toast(m.text); if (shown) on.show(shown); },
  };
  addEventListener('message', (e) => {
    if (e.source !== parent || !on[e.data?.t]) return;
    Promise.resolve().then(() => on[e.data.t](e.data)).catch((err) => { console.error(err); post({ t: 'crash', text: String(err.message || err) }); });
  });
  post({ t: 'boot' });
})();
