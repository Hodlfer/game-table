// IndexedDB with an in-memory fallback, so the app still runs where storage is blocked.
window.Store = (() => {
  // Campaigns have a database of their own. Raising the version of 'table' would hang while an older tab
  // is open, and an older copy of the app could then no longer open it.
  const HOME = { packs: 'table', saves: 'table', campaigns: 'table-campaigns', sittings: 'table-campaigns' };
  const names = (db) => Object.keys(HOME).filter((s) => HOME[s] === db);
  const mem = Object.fromEntries(Object.keys(HOME).map((s) => [s, new Map()]));
  const open = Object.fromEntries([...new Set(Object.values(HOME))].map((name) => [name, new Promise((res) => {
    try {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => names(name).forEach((s) => r.result.createObjectStore(s));
      r.onsuccess = () => res(r.result);
      r.onerror = () => res(null);
    } catch { res(null); }
  })]));
  async function run(store, mode, fn, fallback) {
    const db = await open[HOME[store]];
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
