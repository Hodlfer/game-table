// Keeps the app itself available with no internet. Fresh copy first, saved copy otherwise.
const CACHE = 'table-3';
const FILES = ['./', 'index.html', 'shell.css', 'config.js', 'pack.js', 'store.js', 'log.js', 'net.js', 'shell.js', 'runtime.js', 'runtime.css', 'icon.svg', 'vendor/qrcode.js', 'vendor/jsQR.js', 'fonts/lilita.woff2', 'fonts/figtree.woff2'];
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))); });
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    try {
      const r = await fetch(e.request, { signal: AbortSignal.timeout(4000) });
      if (r.ok) c.put(e.request, r.clone());
      return r;
    } catch { return (await c.match(e.request, { ignoreSearch: true })) || (e.request.mode === 'navigate' && await c.match('./')) || Response.error(); }
  })());
});
