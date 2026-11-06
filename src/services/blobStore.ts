/** On-device cache of decrypted thumbnails (IndexedDB). Cleared on sign-out. */
const DB = 'moments-media';
const STORE = 'blobs';

let dbPromise: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const req = run(d.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const blobStore = {
  put: (key: string, blob: Blob) => tx('readwrite', (s) => s.put(blob, key)).catch(() => undefined),
  get: (key: string) => tx<Blob | undefined>('readonly', (s) => s.get(key)).catch(() => undefined),
  delete: (key: string) => tx('readwrite', (s) => s.delete(key)).catch(() => undefined),
  clear: () => tx('readwrite', (s) => s.clear()).catch(() => undefined),
};
