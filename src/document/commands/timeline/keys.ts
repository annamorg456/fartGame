// Keyframe commands (SPEC §26.1, B14): add/replace, delete, move and re-ease keys on the transform, param and
// attachment rows of an entity. Keys are addressed by entity, row id and time (one key per row per frame); times are
// snapped to the output frame rate and stay in seconds. Every edit is one undo step.
import { type Draft, isDraft, current } from 'immer';
import { DEFAULT_EASING, type Easing, EASINGS, type EntityTracks, isEmptyTracks, type Keyframe, sameKeyTime, snapToFrame } from '../../../animation/timeline/model.ts';
import { rowParam } from '../../../animation/timeline/rows.ts';
import type { Command } from '../../store.ts';
import type { Id, SceneDoc } from '../../types.ts';

export interface KeyRef {
  id: Id;
  /** 'transform', 'attach' or 'param:<id>'. */
  row: string;
  t: number;
}

export interface KeyEntry<T = unknown> {
  id: Id;
  row: string;
  t: number;
  value: T;
  easing?: Easing;
}

/** A plain copy of a value that may be an Immer draft (stored values must never alias the draft). */
export function plain<T>(value: T): T {
  const base = (isDraft(value) ? current(value as Draft<T>) : value) as T;
  return base === null || typeof base !== 'object' ? base : structuredClone(base);
}

export function tracksOf(doc: Draft<SceneDoc>, id: Id): Draft<EntityTracks> {
  return (doc.timeline.tracks[id] ??= {});
}

/** The key list of a row (created on demand when `create`). Layer rows hold blocks, not keys: null. */
export function keyList(tracks: Draft<EntityTracks> | EntityTracks, row: string, create: boolean): Keyframe<unknown>[] | null {
  const t = tracks as EntityTracks;
  if (row === 'transform') return (create ? (t.transformKeys ??= []) : t.transformKeys) ?? null;
  if (row === 'attach') return (create ? (t.attachKeys ??= []) : t.attachKeys) ?? null;
  const param = rowParam(row);
  if (param) {
    if (create) {
      t.params ??= {};
      return (t.params[param] ??= []);
    }
    return t.params?.[param] ?? null;
  }
  return null;
}

/** Inserts a key in time order, or replaces the value of the key on the same frame (keeping its easing). */
export function upsertKey<T>(keys: Keyframe<T>[], t: number, value: T, fps: number, easing?: Easing): void {
  const existing = keys.find((k) => sameKeyTime(k.t, t, fps));
  if (existing) {
    existing.value = value;
    if (easing) existing.easing = easing;
    return;
  }
  const key: Keyframe<T> = { t, value, easing: easing ?? DEFAULT_EASING };
  const at = keys.findIndex((k) => k.t > t);
  if (at < 0) keys.push(key);
  else keys.splice(at, 0, key);
}

/** Removes empty key lists, param maps and tracks. */
export function pruneTracks(doc: Draft<SceneDoc>, id: Id): void {
  const tracks = doc.timeline.tracks[id];
  if (!tracks) return;
  if (tracks.transformKeys?.length === 0) delete tracks.transformKeys;
  if (tracks.attachKeys?.length === 0) delete tracks.attachKeys;
  if (tracks.events?.length === 0) delete tracks.events;
  if (tracks.stackEvents?.length === 0) delete tracks.stackEvents;
  if (tracks.params) {
    for (const [k, list] of Object.entries(tracks.params)) if (list.length === 0) delete tracks.params[k];
    if (Object.keys(tracks.params).length === 0) delete tracks.params;
  }
  if (tracks.layers) {
    for (const [k, list] of Object.entries(tracks.layers)) if (!list || list.length === 0) delete tracks.layers[k as keyof typeof tracks.layers];
    if (Object.keys(tracks.layers).length === 0) delete tracks.layers;
  }
  if (isEmptyTracks(tracks as EntityTracks)) delete doc.timeline.tracks[id];
}

const clampTime = (doc: Draft<SceneDoc>, t: number): number => snapToFrame(Math.min(Math.max(0, t), doc.timeline.duration), doc.timeline.fps);

export const setKeys: Command<{ entries: KeyEntry[]; label?: string; coalesce?: string }> = {
  type: 'timeline/set-keys',
  label: ({ label, entries }) => label ?? (entries.length > 1 ? 'Add keys' : 'Add key'),
  coalesceKey: ({ coalesce }) => coalesce,
  apply: (doc, { entries }) => {
    for (const entry of entries) {
      if (!doc.entities[entry.id] || !Number.isFinite(entry.t)) continue;
      const list = keyList(tracksOf(doc, entry.id), entry.row, true);
      if (!list) continue;
      upsertKey(list, clampTime(doc, entry.t), plain(entry.value), doc.timeline.fps, entry.easing);
      pruneTracks(doc, entry.id);
    }
  },
};

function findKey(doc: Draft<SceneDoc>, ref: KeyRef): { list: Keyframe<unknown>[]; index: number } | null {
  const tracks = doc.timeline.tracks[ref.id];
  const list = tracks ? keyList(tracks, ref.row, false) : null;
  if (!list) return null;
  const index = list.findIndex((k) => sameKeyTime(k.t, ref.t, doc.timeline.fps));
  return index < 0 ? null : { list, index };
}

export const deleteKeys: Command<{ keys: KeyRef[] }> = {
  type: 'timeline/delete-keys',
  label: ({ keys }) => (keys.length > 1 ? 'Delete keys' : 'Delete key'),
  apply: (doc, { keys }) => {
    for (const ref of keys) {
      const found = findKey(doc, ref);
      if (found) found.list.splice(found.index, 1);
      pruneTracks(doc, ref.id);
    }
  },
};

/** Moves keys by `delta` seconds (snapped to frames, inside the duration). A moved key replaces one it lands on. */
export const moveKeys: Command<{ keys: KeyRef[]; delta: number }> = {
  type: 'timeline/move-keys',
  label: ({ keys }) => (keys.length > 1 ? 'Move keys' : 'Move key'),
  apply: (doc, { keys, delta }) => {
    if (!Number.isFinite(delta) || delta === 0) return;
    const fps = doc.timeline.fps;
    const lifted: Array<{ ref: KeyRef; key: Keyframe<unknown> }> = [];
    for (const ref of keys) {
      const found = findKey(doc, ref);
      if (!found) continue;
      const [key] = found.list.splice(found.index, 1);
      if (key) lifted.push({ ref, key: plain(key) });
    }
    for (const { ref, key } of lifted) {
      const list = keyList(tracksOf(doc, ref.id), ref.row, true);
      if (!list) continue;
      const t = clampTime(doc, key.t + delta);
      const clash = list.findIndex((k) => sameKeyTime(k.t, t, fps));
      if (clash >= 0) list.splice(clash, 1);
      const at = list.findIndex((k) => k.t > t);
      const moved = { ...key, t };
      if (at < 0) list.push(moved);
      else list.splice(at, 0, moved);
    }
  },
};

export const setKeyEasing: Command<{ keys: KeyRef[]; easing?: Easing; ease?: number }> = {
  type: 'timeline/key-easing',
  label: () => 'Change easing',
  apply: (doc, { keys, easing, ease }) => {
    for (const ref of keys) {
      const found = findKey(doc, ref);
      const key = found?.list[found.index];
      if (!key) continue;
      if (easing && EASINGS.includes(easing)) key.easing = easing;
      if (ease !== undefined && Number.isFinite(ease)) {
        const a = Math.min(1, Math.max(0, ease));
        if (a === 1) delete key.ease;
        else key.ease = a;
      }
    }
  },
};
