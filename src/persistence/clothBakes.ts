// Stored cloth bakes (SPEC §44.1, BLQ1): a finished bake is kept in IndexedDB under its input hash (the cache key),
// with a pointer from the blanket's identity (project creation time + blanket id) to its latest key, so reopening a
// project finds its bake by hash and an edit after reopening can still re-bake only from the first changed frame.
// At most KEEP bakes are kept (least recently written go first). Every helper swallows errors (a convenience).
import { idbDelete, idbGet, idbSet } from './idb.ts';

export interface StoredCheckpoint {
  frame: number;
  state: Float64Array;
}

export interface StoredBake {
  key: string;
  staticKey: string;
  frames: number;
  /** Particles per frame. */
  n: number;
  /** §49.2: the scene second frame 0 was recorded at (the blanket's bake window start; absent in older bakes = 0). */
  from?: number;
  params: Float32Array;
  capsules: Float32Array;
  bumps: Float32Array;
  /** BLQ2: hands, torso frames and grab / wrap weights (absent in older bakes, whose keys never match now). */
  grabs?: Float32Array;
  /** Body slots: [character id, slot]. */
  slots: Array<[string, number]>;
  data: Uint16Array;
  bounds: Float32Array;
  checkpoints: StoredCheckpoint[];
  at: number;
}

const KEEP = 12;
const INDEX = 'clothBakes:index';
const pointer = (identity: string): string => `clothBake:${identity}`;

export async function loadBake(key: string): Promise<StoredBake | undefined> {
  const value = await idbGet<StoredBake>(key, 'clothBakes');
  return value && value.key === key ? value : undefined;
}

/** The latest bake stored for a blanket identity (any key). */
export async function loadLatestBake(identity: string): Promise<StoredBake | undefined> {
  const key = await idbGet<string>(pointer(identity));
  return key ? loadBake(key) : undefined;
}

export async function saveBake(identity: string, bake: StoredBake): Promise<void> {
  if (!(await idbSet(bake.key, bake, 'clothBakes'))) return;
  await idbSet(pointer(identity), bake.key);
  const index = ((await idbGet<Array<{ key: string; at: number }>>(INDEX)) ?? []).filter((e) => e.key !== bake.key);
  index.push({ key: bake.key, at: bake.at });
  index.sort((a, b) => b.at - a.at);
  for (const old of index.slice(KEEP)) await idbDelete(old.key, 'clothBakes');
  await idbSet(INDEX, index.slice(0, KEEP));
}
