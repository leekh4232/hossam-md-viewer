// Files opened by drop or the picker, kept in IndexedDB (the only storage that
// takes a file handle) so the viewer can show them again after a reload:
// { handle, name, text }. background.js clears them when the browser starts.
const DB = 'open-files';
const STORE = 'files';

function request(mode, run) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(STORE, mode);
      const result = run(tx.objectStore(STORE));
      tx.oncomplete = () => {
        db.close();
        resolve(result.result);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}

export const putOpenFile = (key, file) => request('readwrite', (store) => store.put(file, key));
export const getOpenFile = (key) => request('readonly', (store) => store.get(key));
export const clearOpenFiles = () => request('readwrite', (store) => store.clear());
