// Stores file records in the browser's database.
export async function openStorage(name) {
  const db = await new Promise((ok, fail) => {
    const q = indexedDB.open(name, 1);
    q.onupgradeneeded = () => q.result.createObjectStore('files', { keyPath: 'path' });
    q.onsuccess = () => ok(q.result); q.onerror = () => fail(q.error);
  });
  const run = (mode, f) => new Promise((ok, fail) => {
    const t = db.transaction('files', mode), q = f(t.objectStore('files'));
    t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => fail(t.error);
  });
  return {
    all: () => run('readonly', s => s.getAll()), get: p => run('readonly', s => s.get(p)),
    put: r => run('readwrite', s => s.put(r)), delete: p => run('readwrite', s => s.delete(p)),
    clear: () => run('readwrite', s => s.clear()),
  };
}
