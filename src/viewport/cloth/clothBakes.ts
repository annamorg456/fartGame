// Baked blanket cloth per blanket (SPEC §44.1, BLQ1): the cache the viewport plays, the inputs it was baked from, its
// checkpoints and the bake job filling it. A fresh recording of the inputs (clothSampler.ts) is reconciled here: same
// key → nothing to do; a stored bake with that key (IndexedDB) → adopted; otherwise the first changed frame is found
// and the bake restarts from the last checkpoint before it, while the frames before the change keep playing. Jobs run
// one at a time in the bake worker (bakeClient.ts). No React.
// §49.2 (follow-up #45): each bake covers its blanket's window (target.from, target.frames): bake frame f is scene time
// from + f / 30; playback, the openings and the stored bake follow it.
import { create } from 'zustand';
import { clearClothOpenings, setClothOpenings } from '../../app/clothOpenings.ts';
import { hemOpenings, OPENING_FLOATS, openingEvents } from '../../blanket/cloth/openings.ts';
import { bakeFrameOf, bakeRange, inBake } from '../../blanket/cloth/bakeWindow.ts';
import { clothSize } from '../../blanket/model.ts';
import { type Checkpoint, INPUT_LOOKAHEAD } from '../../blanket/cloth/bake.ts';
import { type BakeJob, startBake } from '../../blanket/cloth/bakeClient.ts';
import { ClothCache } from '../../blanket/cloth/cache.ts';
import { type BakeInputs, type BakeStatic, bakeKey, emptyInputs, firstChangedFrame, staticHash } from '../../blanket/cloth/inputs.ts';
import type { Id } from '../../document/types.ts';
import { loadBake, loadLatestBake, saveBake, type StoredBake } from '../../persistence/clothBakes.ts';
import type { ClothTarget, SlotMap } from './clothInputs.ts';

export type ClothPhase = 'idle' | 'sampling' | 'baking' | 'ready';

export interface ClothStatus {
  phase: ClothPhase;
  /** 0–1 of the current phase. */
  progress: number;
  /** Wall time of the last finished bake (s; review tools). */
  lastBakeSeconds: number | null;
}

/** The viewport's "Blanket: simulating… 60 %" status. */
export const useClothStatus = create<ClothStatus>()(() => ({ phase: 'idle', progress: 0, lastBakeSeconds: null }));

/** Dev/QA: `bypass` shows the parametric blanket everywhere (before/after review sheets). */
export const clothState = { bypass: false };

/** One blanket's bake (read by the dev hooks in clothDev.ts). */
export interface BakeRecord {
  target: ClothTarget;
  identity: string;
  statics: BakeStatic;
  staticKey: string;
  /** The inputs the cache holds (or is being baked from). */
  inputs: BakeInputs;
  slots: SlotMap;
  key: string;
  cache: ClothCache;
  checkpoints: Map<number, Checkpoint>;
  job: BakeJob | null;
  /** Where the next job starts (null: nothing to do). */
  pending: { checkpoint: Checkpoint | null } | null;
  complete: boolean;
  started: number;
  /** The edit count its inputs were recorded at (an edit since: verify the live pose even while playing). */
  syncedAt: number;
  /** PERF6: bumped whenever what clothFrame() returns for any time can change (the view skips unchanged frames). */
  version: number;
}

type Bake = BakeRecord;
const bakes = new Map<Id, Bake>();
let sampling: number | null = null;
let edits = 0;
let versions = 0;
/** §49.2: bumped whenever a bake makes progress (frames written, a recording reconciled): the render wait's mark. */
let progressTicks = 0;
const touch = (bake: Bake): void => {
  bake.version = ++versions;
};

/** The document changed (clothSampler.ts): bakes are suspect until their next recording is reconciled. */
export function markEdited(): void {
  edits++;
  for (const bake of bakes.values()) touch(bake);
  clearClothOpenings();
}

/**
 * BLQ2 (§44.2): publishes where a finished, current bake's cloth opens (the trapped-gas releases use it), or clears it
 * while the bake is incomplete or stale.
 */
function publishOpenings(bake: Bake): void {
  if (!bake.complete || bake.syncedAt !== edits) {
    setClothOpenings(bake.target.id, null);
    return;
  }
  const { na, nw, support } = bake.statics;
  const size = clothSize(support);
  const { frames, n } = bake.cache;
  const pos = new Float32Array(n * 3);
  const nrm = new Float32Array(n * 3);
  const series = new Float32Array(frames * OPENING_FLOATS);
  const valid = new Uint8Array(frames);
  for (let f = 0; f < frames; f++) {
    if (!bake.cache.readFrame(f, pos, nrm)) continue;
    valid[f] = 1;
    hemOpenings(pos, na, nw, size.length / na, size.width / nw, support, series, f * OPENING_FLOATS);
  }
  // §49.2: bake frame f is scene time from + f / 30; the range lets the derived openings cover the rest.
  const from = bake.target.from;
  const list = openingEvents(series, frames, 30, (f) => valid[f] === 1).map((o) => (from > 0 ? { ...o, t: o.t + from } : o));
  setClothOpenings(bake.target.id, list, bakeRange(from, frames));
}

export const editCount = (): number => edits;

/** §49.2: changes whenever any bake progressed (the render wait's stall timeout watches it). */
export const bakeProgress = (): number => progressTicks;

export function setSamplingProgress(progress: number | null): void {
  sampling = progress;
  publish();
}

function publish(): void {
  if (sampling !== null) {
    useClothStatus.setState({ phase: 'sampling', progress: sampling });
    return;
  }
  const busy = [...bakes.values()].filter((b) => !b.complete);
  if (busy.length === 0) {
    useClothStatus.setState({ phase: bakes.size ? 'ready' : 'idle', progress: 1 });
    return;
  }
  const done = busy.reduce((sum, b) => sum + b.cache.validPrefix() / Math.max(1, b.cache.frames), 0);
  useClothStatus.setState({ phase: 'baking', progress: done / busy.length });
}

/** True while a bake still has frames to compute (or a job is queued). */
export const bakesBusy = (): boolean => [...bakes.values()].some((b) => !b.complete);

/** Drops the bakes of blankets that are gone (or no longer bake). */
export function keepOnly(ids: ReadonlySet<Id>): void {
  for (const [id, bake] of bakes) {
    if (ids.has(id)) continue;
    bake.job?.cancel();
    bakes.delete(id);
    setClothOpenings(id, null);
  }
  pump();
  publish();
}

/** §49.2: a stored bake fits a target when it was baked over the same window start (older bakes: 0). */
const storedFits = (stored: StoredBake, target: ClothTarget, statics: BakeStatic, staticKey: string): boolean =>
  stored.staticKey === staticKey && stored.n === (statics.na + 1) * (statics.nw + 1) && (stored.from ?? 0) === target.from;

function fromStored(target: ClothTarget, identity: string, statics: BakeStatic, stored: StoredBake): Bake {
  const inputs: BakeInputs = {
    frames: stored.frames, params: stored.params, capsules: stored.capsules, bumps: stored.bumps,
    grabs: stored.grabs ?? emptyInputs(stored.frames).grabs,
  };
  const cache = new ClothCache(stored.frames, stored.n, stored.data, stored.bounds, new Uint8Array(stored.frames).fill(1));
  return {
    target, identity, statics, staticKey: stored.staticKey, inputs, slots: new Map(stored.slots), key: stored.key, cache,
    checkpoints: new Map(stored.checkpoints.map((c) => [c.frame, { frame: c.frame, state: c.state }])),
    job: null, pending: null, complete: true, started: 0, syncedAt: -1, version: ++versions,
  };
}

function fresh(target: ClothTarget, identity: string, statics: BakeStatic, staticKey: string, inputs: BakeInputs, slots: SlotMap, key: string): Bake {
  const n = (statics.na + 1) * (statics.nw + 1);
  return {
    target, identity, statics, staticKey, inputs, slots, key, cache: new ClothCache(inputs.frames, n), checkpoints: new Map(),
    job: null, pending: { checkpoint: null }, complete: false, started: 0, syncedAt: -1, version: ++versions,
  };
}

/**
 * Takes a new recording of a blanket's inputs: keeps, adopts or (re)bakes. Returns once the decision is made (a
 * stored bake may be read first); the bake itself runs in the background.
 */
export async function reconcile(target: ClothTarget, identity: string, statics: BakeStatic, inputs: BakeInputs, slots: SlotMap,
  recordedAt = edits): Promise<void> {
  await decide(target, identity, statics, inputs, slots);
  progressTicks++;
  const bake = bakes.get(target.id);
  if (bake) {
    bake.syncedAt = recordedAt;
    touch(bake);
    publishOpenings(bake);
  }
}

async function decide(target: ClothTarget, identity: string, statics: BakeStatic, inputs: BakeInputs, slots: SlotMap): Promise<void> {
  const staticKey = staticHash(statics);
  const key = bakeKey(statics, inputs, target.from);
  let bake = bakes.get(target.id);
  if (bake && bake.key === key) return;
  // §49.2: a new window start re-bakes from its first frame (frame indices mean other scene times).
  if (!bake || bake.staticKey !== staticKey || bake.target.bedId !== target.bedId || bake.target.from !== target.from) {
    const stored = (await loadBake(key)) ?? (await loadLatestBake(identity));
    if (stored && storedFits(stored, target, statics, staticKey)) {
      bake?.job?.cancel();
      bake = fromStored(target, identity, statics, stored);
      bakes.set(target.id, bake);
      if (stored.key === key) {
        publish();
        return;
      }
    } else {
      bake?.job?.cancel();
      bakes.set(target.id, fresh(target, identity, statics, staticKey, inputs, slots, key));
      pump();
      publish();
      return;
    }
  }
  const changed = sameSlots(bake.slots, slots) ? firstChangedFrame(bake.inputs, inputs) : 0;
  if (changed < 0 && inputs.frames === bake.inputs.frames) {
    // Re-sampling noise only: the cache still shows this animation.
    bake.key = key;
    if (!bake.complete && !bake.job) resume(bake);
    pump();
    publish();
    return;
  }
  bake.job?.cancel();
  bake.job = null;
  const affected = changed < 0 ? inputs.frames : Math.max(0, changed - INPUT_LOOKAHEAD);
  const from = Math.min(affected, bake.cache.validPrefix());
  console.info(`Blanket cloth: inputs changed at frame ${changed}, re-baking from frame ${from}`);
  bake.cache = bake.cache.resized(inputs.frames);
  bake.cache.invalidateFrom(from);
  touch(bake);
  for (const frame of [...bake.checkpoints.keys()]) if (frame >= from) bake.checkpoints.delete(frame);
  bake.inputs = inputs;
  bake.slots = slots;
  bake.key = key;
  bake.target = target;
  bake.identity = identity;
  bake.complete = bake.cache.validPrefix() >= inputs.frames;
  if (!bake.complete) resume(bake);
  pump();
  publish();
}

function sameSlots(a: SlotMap, b: SlotMap): boolean {
  for (const [id, slot] of b) if (a.has(id) && a.get(id) !== slot) return false;
  return true;
}

/** Queues a bake to continue from its last checkpoint before its first missing frame. */
function resume(bake: Bake): void {
  const prefix = bake.cache.validPrefix();
  let best: Checkpoint | null = null;
  for (const c of bake.checkpoints.values()) if (c.frame < prefix && (!best || c.frame > best.frame)) best = c;
  bake.pending = { checkpoint: best };
}

/** Starts the next queued bake when none is running. */
function pump(): void {
  if ([...bakes.values()].some((b) => b.job)) return;
  const next = [...bakes.values()].find((b) => b.pending && !b.complete);
  if (!next || !next.pending) return;
  const { checkpoint } = next.pending;
  next.pending = null;
  next.started = performance.now();
  const inputs = next.inputs;
  const job = startBake(next.statics, copyInputs(inputs), checkpoint, {
    frames: (start, count, data, bounds) => {
      if (next.inputs !== inputs) return;
      next.cache.writeEncoded(start, count, data, bounds);
      progressTicks++;
      touch(next);
      publish();
    },
    checkpoint: (c) => {
      if (next.inputs === inputs) next.checkpoints.set(c.frame, c);
    },
    done: (ms) => {
      if (next.job !== job) return;
      next.job = null;
      next.complete = next.cache.validPrefix() >= next.cache.frames;
      if (!next.complete) resume(next);
      else {
        console.info(`Blanket cloth baked: ${next.cache.frames} frames in ${(ms / 1000).toFixed(1)} s`);
        useClothStatus.setState({ lastBakeSeconds: ms / 1000 });
        publishOpenings(next);
        void store(next);
      }
      pump();
      publish();
    },
    error: (message) => {
      console.warn('Blanket cloth bake failed:', message);
      if (next.job === job) next.job = null;
      // Worker trouble: retry once on the main thread from where it stopped.
      if (message === 'worker failed') resume(next);
      else next.complete = true;
      pump();
      publish();
    },
  });
  next.job = job;
}

function copyInputs(inputs: BakeInputs): BakeInputs {
  return {
    frames: inputs.frames, params: inputs.params.slice(), capsules: inputs.capsules.slice(), bumps: inputs.bumps.slice(),
    grabs: inputs.grabs.slice(),
  };
}

async function store(bake: Bake): Promise<void> {
  await saveBake(bake.identity, {
    key: bake.key, staticKey: bake.staticKey, frames: bake.cache.frames, n: bake.cache.n, from: bake.target.from,
    params: bake.inputs.params, capsules: bake.inputs.capsules, bumps: bake.inputs.bumps, grabs: bake.inputs.grabs, slots: [...bake.slots],
    data: bake.cache.data, bounds: bake.cache.bounds,
    checkpoints: [...bake.checkpoints.values()].map((c) => ({ frame: c.frame, state: c.state })), at: Date.now(),
  });
}

// ---- Playback ------------------------------------------------------------------------------------------------------

/**
 * The baked cloth of a blanket at scene time `t` into `positions` / `normals` (bed space, the bake's particle grid)
 * and its frame bounds into `bounds`; false when that moment is not baked (§49.2: outside its window), or the document
 * changed in a way that can affect the cloth since the bake's inputs were recorded (the parametric blanket stands in
 * until the re-recording is reconciled and the re-bake reaches this frame).
 */
export function clothFrame(id: Id, t: number, positions: Float32Array, normals: Float32Array, bounds: number[]): boolean {
  return clothFrameAt(id, bakeFrameOf(t, clothStart(id)), positions, normals, bounds);
}

/**
 * clothFrame() at a bake frame value, (t − from) × 30 (PERF6: the editor plays whole 30 Hz frames while playing);
 * false outside the bake (§49.2: before its window too).
 */
export function clothFrameAt(id: Id, frame: number, positions: Float32Array, normals: Float32Array, bounds: number[]): boolean {
  const bake = bakes.get(id);
  if (!bake || clothState.bypass || bake.syncedAt !== edits) return false;
  if (!inBake(frame, bake.cache.frames)) return false;
  if (!bake.cache.sample(Math.max(0, frame), positions, normals)) return false;
  bake.cache.frameBounds(Math.round(Math.max(0, frame)), bounds);
  return true;
}

/**
 * PERF6: changes whenever clothFrame() of this blanket can return something else for the same time (a new bake,
 * written or invalidated frames, an edit, a reconcile); −1 without a bake.
 */
export const clothVersion = (id: Id): number => bakes.get(id)?.version ?? -1;

/** §49.2: where a blanket's bake window starts (scene s; 0 without a bake). */
export const clothStart = (id: Id): number => bakes.get(id)?.target.from ?? 0;

/** Particle grid of a blanket's bake (segments along, across), or null. */
export function clothGrid(id: Id): { na: number; nw: number } | null {
  const bake = bakes.get(id);
  return bake ? { na: bake.statics.na, nw: bake.statics.nw } : null;
}

// ---- Dev / review (clothDev.ts) --------------------------------------------------------------------------------

/** The bakes as they are (dev and review hooks only). */
export const bakeRecords = (): ReadonlyMap<Id, BakeRecord> => bakes;

/** Whether a bake's recording matches the current document (dev hooks). */
export const bakeSynced = (bake: BakeRecord): boolean => bake.syncedAt === edits;
