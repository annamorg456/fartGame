// What a cloth bake depends on (SPEC §44.1, BLQ1): the static part (bed support, fabric, furniture colliders, grid,
// start mode, BLQ2 tucked edges) and one record per 30 Hz frame (the blanket's evaluated cover / fold / side lifts /
// leak, every body proxy capsule near the bed in bed space, BLQ2: the trapped gas injected into its pockets, each
// body's hands with their grab weights and its torso frame with the burrito wrap weight). The cache is keyed by a hash
// of both; an edit re-bakes from the first frame whose inputs changed (`firstChangedFrame`, with a small tolerance so
// re-sampling the same animation never counts as a change). Pure.
import type { BedSupport } from '../model.ts';
import type { BoxCollider } from './colliders.ts';
import { HAND_FLOATS } from './grab.ts';
import { NO_TUCK, type TuckSides } from './tuck.ts';
import { TORSO_FLOATS } from './wrap.ts';
import { DUVET, type Fabric } from './xpbd.ts';

/** Bump when the simulation changes, so stored bakes from older code are not reused (4: §49.2 bake windows). */
export const BAKE_VERSION = 4;
export const CLOTH_FPS = 30;
export const SUBSTEPS = 8;
/** 1 s of settling before frame 0 (SPEC §44.1). */
export const SETTLE_FRAMES = 30;
/** Grid segments (about 48 × 40 for a double duvet): along (head hem → foot hem) and across. */
export const GRID_ALONG = 40;
export const GRID_ACROSS = 48;
/** Capsule slots per frame: up to 6 bodies × 24 proxies. */
export const SLOTS_PER_BODY = 24;
export const MAX_BODIES = 6;
export const CAPSULE_SLOTS = SLOTS_PER_BODY * MAX_BODIES;
export const CAPSULE_FLOATS = 7;
/** BLQ2: gas pocket injections per frame (pressure.ts): x, z, sigma, amount injected (bed space). */
export const MAX_BUMPS = 4;
export const BUMP_FLOATS = 4;
/** cover, fold, sideLiftL, sideLiftR, leak. */
export const PARAM_FLOATS = 5;
/** BLQ2: per body and frame: left hand, right hand (x, y, z, grab weight), torso frame + wrap weight (wrap.ts). */
export const BODY_FLOATS = 2 * HAND_FLOATS + TORSO_FLOATS;
export const HANDS = MAX_BODIES * 2;
/**
 * The longest bake (s); a blanket bakes two minutes from its bake start (§49.2 `bakeFrom`, default 0), the rest of a
 * longer timeline shows the parametric blanket.
 */
export const MAX_BAKE_SECONDS = 120;

export type StartMode = 'shape' | 'drop';

export interface BakeStatic {
  version: number;
  support: BedSupport;
  fabric: Fabric;
  boxes: BoxCollider[];
  /** 'shape': the parametric blanket at frame 0, settled 1 s; 'drop': flat above the bed, falling from frame 0. */
  start: StartMode;
  na: number;
  nw: number;
  /** BLQ2: tucked edges (pinned under the mattress). */
  tuck: TuckSides;
}

export interface BakeInputs {
  frames: number;
  /** cover, fold, sideLiftL, sideLiftR, leak per frame. */
  params: Float32Array;
  /** CAPSULE_SLOTS × (ax, ay, az, bx, by, bz, radius) per frame; radius 0 = empty slot. */
  capsules: Float32Array;
  /** MAX_BUMPS gas pockets × (x, z, sigma, amount injected) per frame; amount 0 = none. */
  bumps: Float32Array;
  /** MAX_BODIES × BODY_FLOATS per frame: hands with grab weights, torso frame with the wrap weight. */
  grabs: Float32Array;
}

export function emptyInputs(frames: number): BakeInputs {
  return {
    frames,
    params: new Float32Array(frames * PARAM_FLOATS),
    capsules: new Float32Array(frames * CAPSULE_SLOTS * CAPSULE_FLOATS),
    bumps: new Float32Array(frames * MAX_BUMPS * BUMP_FLOATS),
    grabs: new Float32Array(frames * MAX_BODIES * BODY_FLOATS),
  };
}

/** Frames a bake starting at scene second `from` records: [from, min(duration, from + 120 s)] at 30 Hz, both ends. */
export const frameCount = (duration: number, from = 0): number =>
  Math.floor(Math.min(MAX_BAKE_SECONDS, Math.max(0, duration - from)) * CLOTH_FPS + 1e-6) + 1;

/**
 * Furniture colliders of a bed in bed space (SPEC §44.1: mattress, frame, headboard, pillows), from its support; the
 * measured double bed (asset-pipeline/blender/furniture/bedroom.py: 22 cm mattress on 10–32 cm rails, a 7 cm headboard
 * 1.05 m high, two 68 × 46 cm pillows) matches these proportions.
 */
export function bedColliders(s: BedSupport): BoxCollider[] {
  const head = s.centerZ - s.length / 2;
  const foot = s.centerZ + s.length / 2;
  const hw = s.width / 2;
  const mattressBottom = Math.max(0.05, s.top - 0.22);
  const mu = DUVET.furnitureFriction;
  const out: BoxCollider[] = [
    { min: [-hw, mattressBottom, head], max: [hw, s.top, foot], radius: 0.04, friction: mu },
    { min: [-hw - 0.03, Math.min(0.1, mattressBottom * 0.5), head - 0.03], max: [hw + 0.03, mattressBottom, foot + 0.03], radius: 0.012, friction: mu },
    { min: [-hw - 0.05, 0, head - 0.1], max: [hw + 0.05, s.top + 0.51, head - 0.03], radius: 0.02, friction: mu },
  ];
  const p = s.pillowArea;
  if (p.minX < p.maxX && p.minZ < p.maxZ) {
    const mid = (p.minX + p.maxX) / 2;
    const r = 0.06;
    const top = Math.max(s.top + 0.1, p.top);
    out.push({ min: [p.minX, s.top - 0.02, p.minZ], max: [mid - 0.04, top, p.maxZ], radius: r, friction: mu });
    out.push({ min: [mid + 0.04, s.top - 0.02, p.minZ], max: [p.maxX, top, p.maxZ], radius: r, friction: mu });
  }
  return out;
}

/**
 * BLQ2 (§44.2): colliders of a couch throw in couch space: the seat cushions under the support, the backrest behind
 * its head line and the arms beside the seat (from the couch's footprint, when known).
 */
export function couchColliders(s: BedSupport, couchWidth?: number): BoxCollider[] {
  const head = s.centerZ - s.length / 2;
  const foot = s.centerZ + s.length / 2;
  const half = Math.max(s.width / 2 + 0.1, (couchWidth ?? s.width + 0.5) / 2 - 0.2);
  const mu = DUVET.furnitureFriction;
  const out: BoxCollider[] = [
    { min: [-half, Math.max(0.05, s.top - 0.25), head], max: [half, s.top, foot], radius: 0.05, friction: mu },
    { min: [-half, Math.max(0.05, s.top - 0.25), head - 0.28], max: [half, s.top + 0.45, head - 0.01], radius: 0.06, friction: mu },
  ];
  if (couchWidth !== undefined && couchWidth / 2 > half + 0.05) {
    const arm = couchWidth / 2;
    out.push({ min: [half, 0.05, head - 0.28], max: [arm, s.top + 0.18, foot], radius: 0.06, friction: mu });
    out.push({ min: [-arm, 0.05, head - 0.28], max: [-half, s.top + 0.18, foot], radius: 0.06, friction: mu });
  }
  return out;
}

/** The static part of a blanket's bake (a bed's, or BLQ2 a couch throw's). */
export function bakeStatic(support: BedSupport, start: StartMode = 'shape', fabric: Fabric = DUVET, tuck: TuckSides = NO_TUCK,
  couchWidth?: number): BakeStatic {
  const boxes = support.kind === 'couch' ? couchColliders(support, couchWidth) : bedColliders(support);
  return { version: BAKE_VERSION, support, fabric, boxes, start, na: GRID_ALONG, nw: GRID_ACROSS, tuck: { ...tuck } };
}

// ---- Hashing ------------------------------------------------------------------------------------------------------

/** Values are hashed at 0.5 mm (radians and params: 1/2000), so float noise below that does not change the key. */
const QUANT = 2000;

function fnv(h: number, value: number): number {
  let v = Math.round(value * QUANT) | 0;
  for (let b = 0; b < 4; b++) {
    h ^= v & 0xff;
    h = Math.imul(h, 16777619);
    v >>>= 8;
  }
  return h >>> 0;
}

function hashArray(h: number, a: ArrayLike<number>, from: number, to: number): number {
  for (let i = from; i < to; i++) h = fnv(h, a[i]!);
  return h;
}

/** Hash of the inputs of one frame. */
export function frameHash(inputs: BakeInputs, f: number): number {
  let h = 2166136261;
  h = hashArray(h, inputs.params, f * PARAM_FLOATS, (f + 1) * PARAM_FLOATS);
  const cs = CAPSULE_SLOTS * CAPSULE_FLOATS;
  h = hashArray(h, inputs.capsules, f * cs, (f + 1) * cs);
  const bs = MAX_BUMPS * BUMP_FLOATS;
  h = hashArray(h, inputs.bumps, f * bs, (f + 1) * bs);
  const gs = MAX_BODIES * BODY_FLOATS;
  return hashArray(h, inputs.grabs, f * gs, (f + 1) * gs);
}

function hashString(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export const staticHash = (s: BakeStatic): string => hashString(JSON.stringify(s)).toString(36);

/** The cache key: everything that affects the bake (§49.2: and where it starts, `from` scene seconds). */
export function bakeKey(s: BakeStatic, inputs: BakeInputs, from = 0): string {
  let h = 2166136261;
  let g = 5381;
  for (let f = 0; f < inputs.frames; f++) {
    const fh = frameHash(inputs, f);
    h = Math.imul(h ^ fh, 16777619) >>> 0;
    g = (Math.imul(g, 33) ^ fh) >>> 0;
  }
  return `${staticHash(s)}-${inputs.frames}-${Math.round(from * CLOTH_FPS)}-${h.toString(36)}${g.toString(36)}`;
}

/** BLQ2: bodies first recorded this late (frames) are taken to have been there from frame 0 (backfillLateBodies). */
export const BACKFILL_FRAMES = 15;

/**
 * BLQ2 finding: the recorder can miss a body in the first frames of a recording (an attached sleeper showed up at
 * frame 5, already lying where the cloth was, and the collision pushed the cloth under it). A body slot whose first
 * capsules come within BACKFILL_FRAMES gets that pose copied back to frame 0. Returns the slots filled.
 */
export function backfillLateBodies(inputs: BakeInputs): number[] {
  const cs = CAPSULE_SLOTS * CAPSULE_FLOATS;
  const filled: number[] = [];
  for (let body = 0; body < MAX_BODIES; body++) {
    const at = (f: number): number => f * cs + body * SLOTS_PER_BODY * CAPSULE_FLOATS;
    const present = (f: number): boolean => {
      for (let k = 0; k < SLOTS_PER_BODY; k++) if (inputs.capsules[at(f) + k * CAPSULE_FLOATS + 6]! > 0) return true;
      return false;
    };
    if (inputs.frames === 0 || present(0)) continue;
    let first = -1;
    for (let f = 1; f < Math.min(inputs.frames, BACKFILL_FRAMES + 1); f++) {
      if (present(f)) {
        first = f;
        break;
      }
    }
    if (first < 0) continue;
    const src = inputs.capsules.slice(at(first), at(first) + SLOTS_PER_BODY * CAPSULE_FLOATS);
    for (let f = 0; f < first; f++) inputs.capsules.set(src, at(f));
    filled.push(body);
  }
  return filled;
}

function differs(a: ArrayLike<number>, b: ArrayLike<number>, from: number, to: number, tol: number): boolean {
  for (let i = from; i < to; i++) if (Math.abs(a[i]! - b[i]!) > tol) return true;
  return false;
}

/**
 * The first frame whose inputs differ (capsules and bumps by more than `tol` m, params by more than 1e-4), or −1 when
 * every frame of `next` matches `prev`. A longer `next` whose shared frames match changes at prev.frames.
 */
export function firstChangedFrame(prev: BakeInputs, next: BakeInputs, tol = 0.003): number {
  const shared = Math.min(prev.frames, next.frames);
  const cs = CAPSULE_SLOTS * CAPSULE_FLOATS;
  const bs = MAX_BUMPS * BUMP_FLOATS;
  const gs = MAX_BODIES * BODY_FLOATS;
  for (let f = 0; f < shared; f++) {
    if (differs(prev.params, next.params, f * PARAM_FLOATS, (f + 1) * PARAM_FLOATS, 1e-4)) return f;
    if (differs(prev.capsules, next.capsules, f * cs, (f + 1) * cs, tol)) return f;
    if (differs(prev.bumps, next.bumps, f * bs, (f + 1) * bs, tol)) return f;
    if (differs(prev.grabs, next.grabs, f * gs, (f + 1) * gs, tol)) return f;
  }
  return next.frames > prev.frames ? prev.frames : -1;
}
