// IndexedDB with an in-memory fallback, so the app still runs where storage is blocked.
window.Store = (() => {
  const mem = { packs: new Map(), saves: new Map() };
  const open = new Promise((res) => {
    try {
      const r = indexedDB.open('table', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('packs'); r.result.createObjectStore('saves'); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => res(null);
    } catch { res(null); }
  });
  async function run(store, mode, fn, fallback) {
    const db = await open;
    if (!db) return fallback(mem[store]);
    return new Promise((res, rej) => {
      const tx = db.transaction(store, mode);
      const q = fn(tx.objectStore(store));
      tx.oncomplete = () => res(q.result);
      tx.onerror = tx.onabort = () => rej(tx.error || new Error('Storage failed'));
    });
  }
  return {
    get: (s, k) => run(s, 'readonly', (o) => o.get(k), (m) => m.get(k)),
    put: (s, k, v) => run(s, 'readwrite', (o) => o.put(v, k), (m) => void m.set(k, v)),
    del: (s, k) => run(s, 'readwrite', (o) => o.delete(k), (m) => void m.delete(k)),
    all: (s) => run(s, 'readonly', (o) => o.getAll(), (m) => [...m.values()]),
  };
})();
