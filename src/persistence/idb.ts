// Tiny IndexedDB stores for app-level data that must survive reloads but is not part of a project (SPEC §14):
// - 'kv': the last project folder handle (FileSystemDirectoryHandle is structured-cloneable, localStorage cannot hold it)
// - 'thumbnails' (B11): rendered thumbnails by cache key ({ blob, at })
// - 'presets' (B11): user character presets by id
// - 'templates' (B13): user scene templates by id ({ template, thumbnail })
// - 'assets' (P3): bytes of imported project files by path, so an autosaved session restores with its sounds (SND1:
//   and the files of my sounds)
// - 'sounds', 'soundGroups' (SND1): my sounds and sound groups by id
// - 'fartPresets' (P6): my fart presets (a shape over a built-in preset) by id
// - 'clothBakes' (BLQ1): baked blanket cloth caches by input hash (SPEC §44.1), so reopening a project does not re-bake
// Every helper swallows errors: private windows can block IndexedDB, and all of this is a convenience.
const DB_NAME = 'scene-studio';
const DB_VERSION = 7;
export type IdbStore = 'kv' | 'thumbnails' | 'presets' | 'templates' | 'assets' | 'sounds' | 'soundGroups' | 'fartPresets' | 'clothBakes';
const STORES: readonly IdbStore[] = ['kv', 'thumbnails', 'presets', 'templates', 'assets', 'sounds', 'soundGroups', 'fartPresets', 'clothBakes'];

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      for (const store of STORES) if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB is unavailable'));
  });
}

async function run<T>(store: IdbStore, mode: IDBTransactionMode, action: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = action(db.transaction(store, mode).objectStore(store));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
    });
  } finally {
    db.close();
  }
}

export async function idbGet<T>(key: string, store: IdbStore = 'kv'): Promise<T | undefined> {
  try {
    return (await run(store, 'readonly', (s) => s.get(key))) as T | undefined;
  } catch {
    return undefined;
  }
}

/** Resolves false when the value could not be stored. */
export async function idbSet(key: string, value: unknown, store: IdbStore = 'kv'): Promise<boolean> {
  try {
    await run(store, 'readwrite', (s) => s.put(value, key));
    return true;
  } catch {
    return false;
  }
}

export async function idbDelete(key: string, store: IdbStore = 'kv'): Promise<void> {
  try {
    await run(store, 'readwrite', (s) => s.delete(key));
  } catch {
    // See the header.
  }
}

/** Every value of a store (user presets). */
export async function idbAll<T>(store: IdbStore): Promise<T[]> {
  try {
    return (await run(store, 'readonly', (s) => s.getAll())) as T[];
  } catch {
    return [];
  }
}

