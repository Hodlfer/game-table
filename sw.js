// Keeps the app itself available with no internet. Fresh copy first, saved copy otherwise.
const CACHE = 'table-12';
const FILES = ['./', 'index.html', 'shell.css', 'config.js', 'pack.js', 'store.js', 'campaign.js', 'log.js', 'net.js', 'shell.js', 'runtime.js', 'runtime.css', 'icon.svg', 'vendor/qrcode.js', 'vendor/jsQR.js', 'fonts/lilita.woff2', 'fonts/figtree.woff2'];
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))); });
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    try {
      // GitHub lets browsers keep files for 10 minutes, which would mix old and new ones after an update. So always ask.
      const r = await fetch(e.request.url, { cache: 'no-cache', redirect: e.request.redirect, signal: AbortSignal.timeout(4000) });
      if (!r.ok) return r;
      c.put(e.request, r.clone());
      // The page keeps its own copies too, for as long as the headers say.
      const headers = new Headers(r.headers); headers.set('cache-control', 'no-cache');
      return new Response(r.body, { status: r.status, statusText: r.statusText, headers });
    } catch { return (await c.match(e.request, { ignoreSearch: true })) || (e.request.mode === 'navigate' && await c.match('./')) || Response.error(); }
  })());
});
