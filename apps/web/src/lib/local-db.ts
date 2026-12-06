/**
 * A very small IndexedDB wrapper: a handful of object stores, each used as a
 * key/value map. No library — the needs are get-all, put-many, delete and
 * clear, and every call must fail soft (private windows, storage blocked by
 * policy, quota), because the local copy is only ever a head start.
 */

const DB_NAME = 'comms-local';
/** Bump when a store changes shape; the upgrade drops everything. */
const DB_VERSION = 1;
export const STORES = ['rows', 'threads', 'meta', 'queue'] as const;
export type StoreName = (typeof STORES)[number];

let opening: Promise<IDBDatabase | null> | null = null;

export function openLocalDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  opening ??= new Promise((resolve) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      resolve(null);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of Array.from(db.objectStoreNames)) db.deleteObjectStore(name);
      for (const name of STORES) db.createObjectStore(name);
    };
    req.onsuccess = () => {
      const db = req.result;
      // Another tab upgrading must not wait on us.
      db.onversionchange = () => {
        db.close();
        opening = null;
      };
      resolve(db);
    };
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return opening;
}

function done(tx: IDBTransaction): Promise<boolean> {
  return new Promise((resolve) => {
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => resolve(false);
    tx.onabort = () => resolve(false);
  });
}

export async function getAll<T>(store: StoreName): Promise<Map<string, T>> {
  const db = await openLocalDb();
  const out = new Map<string, T>();
  if (!db) return out;
  try {
    const tx = db.transaction(store, 'readonly');
    const os = tx.objectStore(store);
    const req = os.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      out.set(String(cursor.key), cursor.value as T);
      cursor.continue();
    };
    await done(tx);
  } catch {
    /* fall through with whatever was read */
  }
  return out;
}

export async function getOne<T>(store: StoreName, key: string): Promise<T | undefined> {
  const db = await openLocalDb();
  if (!db) return undefined;
  try {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).get(key);
    await done(tx);
    return req.result as T | undefined;
  } catch {
    return undefined;
  }
}

export async function putMany(
  store: StoreName,
  entries: Iterable<[string, unknown]>,
  remove: Iterable<string> = [],
): Promise<boolean> {
  const db = await openLocalDb();
  if (!db) return false;
  try {
    const tx = db.transaction(store, 'readwrite');
    const os = tx.objectStore(store);
    for (const [key, value] of entries) os.put(value, key);
    for (const key of remove) os.delete(key);
    return await done(tx);
  } catch {
    return false;
  }
}

export async function clearStores(stores: readonly StoreName[] = STORES): Promise<void> {
  const db = await openLocalDb();
  if (!db) return;
  try {
    const tx = db.transaction(stores as StoreName[], 'readwrite');
    for (const s of stores) tx.objectStore(s).clear();
    await done(tx);
  } catch {
    /* nothing to clear */
  }
}
