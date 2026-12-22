// Handles of files opened by drop or the picker, kept in IndexedDB (the only
// storage that takes a handle) so the viewer can read them again after a
// reload. Only the handle is stored, never the file's text.
const DB = 'file-handles';
const STORE = 'handles';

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

export const putHandle = (key, handle) => request('readwrite', (store) => store.put(handle, key));
export const getHandle = (key) => request('readonly', (store) => store.get(key));
export const clearHandles = () => request('readwrite', (store) => store.clear());
