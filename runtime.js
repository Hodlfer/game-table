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
  // Tap runs `tap`; press and hold runs `hold`.
  const press = (el, { tap, hold }) => {
    let t, held, x, y;
    el.addEventListener('pointerdown', (e) => { held = false; x = e.clientX; y = e.clientY; if (hold) t = setTimeout(() => { held = true; hold(); }, 420); });
    el.addEventListener('pointermove', (e) => { if (Math.hypot(e.clientX - x, e.clientY - y) > 9) clearTimeout(t); });
    for (const n of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(n, () => clearTimeout(t));
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('click', (e) => { if (held) { e.stopPropagation(); return; } tap?.(e); });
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
    el.addEventListener('wheel', (e) => { e.preventDefault(); zoom(...at(e), e.deltaY < 0 ? 1.15 : 1 / 1.15); }, { passive: false });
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
  const kit = { h, img, toast, sheet, inspect, press, surface, story, url: (n) => urls[n], data: ctx.data };

  function sync(sealed) {
    const n = state.players.length, out = {};
    for (let s = 0; s < n; s++) out[s] = clone(G.view(state.g, s));
    const over = G.over?.(state.g) || null;
    post({ t: 'sync', state, views: out, active: over ? [] : G.active(state.g), over, sealed });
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
    restore(m) { state = m.state; sync(); },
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
