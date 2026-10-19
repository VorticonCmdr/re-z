// Files the game writes (saved games SAVEn.Z, OPTIONS.CFG) kept in the browser: IndexedDB
// database 'z1996-files', store 'files' (key: the DOS model's 'C:NAME' key, value: the bytes).
// The DOS model (src/game/dos.js) starts with them in its overlay and hands every written file
// over when the game closes it. Without IndexedDB (private windows, blocked storage) the files
// live only as long as the page [host].
const DB = 'z1996-files';
const STORE = 'files';

function open() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

// { overlay: Map key -> Uint8Array, persist(key, bytes) } for the DOS profile
export async function savedFiles() {
  const overlay = new Map();
  let db = null;
  try {
    db = await open();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).openCursor();
      req.onsuccess = () => {
        const c = req.result;
        if (!c) { resolve(); return; }
        overlay.set(String(c.key), new Uint8Array(c.value));
        c.continue();
      };
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('saved games are not kept (no IndexedDB):', err);
    db = null;
  }
  const persist = (key, bytes) => {
    if (!db) return;
    try {
      db.transaction(STORE, 'readwrite').objectStore(STORE).put(bytes.slice().buffer, key);
    } catch (err) {
      console.warn('could not keep', key, err);
    }
  };
  return { overlay, persist };
}
