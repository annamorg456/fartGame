// Ragdoll-lite (ANQ3, SPEC §44.6): a short baked Verlet ragdoll for falls, faints and stack collapses. Sixteen points
// (pelvis, chest, neck, head centre, shoulders, elbows, wrists, hips, knees, ankles; points.ts) joined by rigid links,
// a braced torso, anatomical joint limits (limits.ts: knees and elbows bend one way and at most ~150°, the hips and
// shoulders rotate and swing within their ranges, the spine and neck fold forward more than back or sideways), the
// arms kept out of the trunk and thighs (collide.ts), gravity, and a support height field (whatever is below: floor,
// couch, bed, table) with friction; a tall step is a wall. Baked at 120 Hz (4 substeps per 30 Hz frame, 10 constraint
// passes) from the posed body at the start (positions and the clip's velocity) until it settles or 3 s pass. The bake
// is deterministic (fixed order, doubles inside): two bakes of the same input are byte-identical. Pure: no three.js.
// The bake is world-space; rig.ts turns its frames into bone rotations, blend.ts says when it shows.
import { selfClearances, solveSelfCollision } from './collide.ts';
import { HINGES, hingeSpans, type LimitState, prepareLimits, solveLimits } from './limits.ts';
import { LINKS, MASSES, P, POINT_COUNT, POINT_RADII } from './points.ts';

export { LINKS, POINT_COUNT, POINT_RADII, RAGDOLL_POINTS, type RagdollPoint } from './points.ts';
export { HINGES, hingeBend, limbTwists } from './limits.ts';

/** Braces that keep the shoulders, the hips and the trunk a rigid-ish box (the spine bends through pelvis–chest). */
const BRACES: ReadonlyArray<readonly [number, number]> = [
  [P.shoulder_l, P.shoulder_r], [P.hip_l, P.hip_r], [P.neck, P.shoulder_l], [P.neck, P.shoulder_r],
  [P.pelvis, P.shoulder_l], [P.pelvis, P.shoulder_r], [P.chest, P.hip_l], [P.chest, P.hip_r],
];
/** Share of a joint limit's violation corrected per pass: soft limits do not fight the links and the support. */
const HINGE_STIFFNESS = 0.25;

export const BAKE_FPS = 30;
const SUBSTEPS = 4;
const ITERATIONS = 10;
const GRAVITY = -9.81;
/** Per-substep velocity damping (limp body, air). */
const DAMPING = 0.012;
/** Share of the sliding motion friction removes per substep while a point touches the support. */
const FRICTION = 0.55;
/** Slides slower than this per substep (m; 0.3 m/s) stick. */
const STATIC_SLIDE = 0.0025;
/** Share of the vertical motion a touching point loses per substep. */
const CONTACT_DAMPING = 0.4;
/**
 * A support higher than this above the point's bottom is a wall: it blocks sideways instead of lifting the point (a
 * falling point sinks at most ~4 cm per substep at the speed cap, so only landings lift; sliding into an armrest, a
 * cushion edge or a backrest never pops a point up onto it).
 */
const STEP_UP = 0.06;
/** Longest bake (s) and the stillness that counts as settled (m per frame, frames in a row). */
export const MAX_BAKE_S = 3;
const STILL = 0.0015;
const LATE_S = 2;
const LATE_STILL = 0.005;
const STILL_FRAMES = 6;
const MAX_SPEED = 5;
/** Below this motion per frame (m) the damping ramps up by DAMPING_RAMP per frame, up to MAX_DAMPING. */
const SLOW = 0.025;
const DAMPING_RAMP = 0.02;
const MAX_DAMPING = 0.3;

/** Heights of the support (world y of the highest upward surface) on a regular grid in x and z. */
export interface SupportField {
  /** World x, z of cell (0, 0). */
  x0: number;
  z0: number;
  cell: number;
  nx: number;
  nz: number;
  /** nx × nz heights, row-major in z (index = iz · nx + ix); +Infinity = no floor there (outside the room: a wall). */
  heights: Float32Array;
  /** Height used outside the grid. */
  outside: number;
  /** The hard floor: no point ever goes below it (the room floor). */
  floor: number;
}

/** A flat floor at height y (tests, and the fallback when nothing else is known). */
export function flatSupport(y = 0): SupportField {
  return { x0: 0, z0: 0, cell: 1, nx: 1, nz: 1, heights: new Float32Array([y]), outside: y, floor: y };
}

/** Support height at (x, z): bilinear between the cell centres; outside the grid the `outside` height. */
export function supportHeight(field: SupportField, x: number, z: number): number {
  const fx = (x - field.x0) / field.cell;
  const fz = (z - field.z0) / field.cell;
  if (fx < 0 || fz < 0 || fx > field.nx - 1 || fz > field.nz - 1) return field.outside;
  const ix = Math.min(field.nx - 2, Math.floor(fx));
  const iz = Math.min(field.nz - 2, Math.floor(fz));
  if (field.nx < 2 || field.nz < 2) return field.heights[0] ?? field.outside;
  const u = fx - ix;
  const v = fz - iz;
  const h = (i: number, k: number): number => field.heights[k * field.nx + i]!;
  const a = h(ix, iz);
  const b = h(ix + 1, iz);
  const c = h(ix, iz + 1);
  const d = h(ix + 1, iz + 1);
  // A wall cell next to a floor cell: take the nearest corner (no ramps up a wall).
  if (![a, b, c, d].every(Number.isFinite) || Math.max(a, b, c, d) - Math.min(a, b, c, d) > STEP_UP) {
    const near = (u < 0.5 ? (v < 0.5 ? a : c) : (v < 0.5 ? b : d));
    return near;
  }
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

export interface RagdollInput {
  /** World positions of the points at the start (POINT_COUNT × 3). */
  start: ArrayLike<number>;
  /** World positions one 30 Hz frame earlier (the clip's motion gives the starting velocity); absent = at rest. */
  previous?: ArrayLike<number> | null;
  support: SupportField;
  /** Seed of the tiny start nudge that breaks perfect balance. */
  seed: number;
  /** Extra initial velocity of every point (m/s, e.g. a push). */
  push?: readonly [number, number, number];
  /** Longest bake (s, ≤ MAX_BAKE_S). */
  seconds?: number;
}

export interface RagdollBake {
  fps: number;
  /** Frames of POINT_COUNT × 3 world positions (frame 0 = the start). */
  frames: Float32Array;
  count: number;
  /** Seconds after the start when it came to rest (or the bake length). */
  settledAt: number;
}

/** Deterministic hash in [0, 1) (mulberry-style integer mix). */
function hash01(seed: number, i: number): number {
  let h = (seed ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

interface State {
  x: Float64Array;
  prev: Float64Array;
  inv: Float64Array;
  rest: Float64Array;
  brace: Float64Array;
  hinge: Float64Array;
  /** Bend-direction, cone and half-space limits widened to the start, and the arms' clearances from the trunk. */
  limits: LimitState;
  clear: Float64Array;
  /** Points that started under a surface (legs under a table): they only meet the floor. */
  under: Uint8Array;
  /** Points that touched the support in the last substep (the limits swivel a limb whose end rests). */
  contact: Uint8Array;
}

const dist = (x: Float64Array, a: number, b: number): number =>
  Math.hypot(x[a * 3]! - x[b * 3]!, x[a * 3 + 1]! - x[b * 3 + 1]!, x[a * 3 + 2]! - x[b * 3 + 2]!);

/** Moves a and b along their line so their distance is within [lo, hi] (mass-weighted; `stiffness` of the way). */
function solveDistance(s: State, a: number, b: number, lo: number, hi: number, stiffness = 1): void {
  const x = s.x;
  const dx = x[b * 3]! - x[a * 3]!;
  const dy = x[b * 3 + 1]! - x[a * 3 + 1]!;
  const dz = x[b * 3 + 2]! - x[a * 3 + 2]!;
  const d = Math.hypot(dx, dy, dz);
  if (d < 1e-9) return;
  const target = d < lo ? lo : d > hi ? hi : d;
  if (target === d) return;
  const wa = s.inv[a]!;
  const wb = s.inv[b]!;
  const k = (stiffness * (d - target)) / (d * (wa + wb));
  x[a * 3] = x[a * 3]! + dx * k * wa;
  x[a * 3 + 1] = x[a * 3 + 1]! + dy * k * wa;
  x[a * 3 + 2] = x[a * 3 + 2]! + dz * k * wa;
  x[b * 3] = x[b * 3]! - dx * k * wb;
  x[b * 3 + 1] = x[b * 3 + 1]! - dy * k * wb;
  x[b * 3 + 2] = x[b * 3 + 2]! - dz * k * wb;
}

/**
 * Removes the motion of point i into a wall (the support's downhill direction is the wall's normal); true when that
 * took it out of the wall.
 */
function slideAlongWall(s: State, field: SupportField, i: number): boolean {
  const x = s.x;
  const px = x[i * 3]!;
  const pz = x[i * 3 + 2]!;
  const e = field.cell;
  const gx = supportHeight(field, px + e, pz) - supportHeight(field, px - e, pz);
  const gz = supportHeight(field, px, pz + e) - supportHeight(field, px, pz - e);
  const len = Math.hypot(gx, gz);
  if (!Number.isFinite(len) || len < 1e-9) return false;
  const nx = -gx / len;
  const nz = -gz / len;
  const into = (px - s.prev[i * 3]!) * nx + (pz - s.prev[i * 3 + 2]!) * nz;
  if (into >= 0) return false;
  const qx = px - into * nx;
  const qz = pz - into * nz;
  const h = supportHeight(field, qx, qz);
  if (!Number.isFinite(h) || h - (x[i * 3 + 1]! - POINT_RADII[i]!) > STEP_UP) return false;
  x[i * 3] = qx;
  x[i * 3 + 2] = qz;
  return true;
}

/** Keeps every point above the support (walls block sideways); returns nothing, marks contacts in `touching`. */
function solveSupport(s: State, field: SupportField, touching: Uint8Array): void {
  const x = s.x;
  for (let i = 0; i < POINT_COUNT; i++) {
    const r = POINT_RADII[i]!;
    if (x[i * 3 + 1]! - r < field.floor) {
      x[i * 3 + 1] = field.floor + r;
      touching[i] = 1;
    }
    if (s.under[i]) continue;
    let h = supportHeight(field, x[i * 3]!, x[i * 3 + 2]!);
    const bottom = x[i * 3 + 1]! - r;
    if (bottom >= h) continue;
    if (h - bottom > STEP_UP || !Number.isFinite(h)) {
      // A wall: the part of this substep's motion that went into it is cancelled (it slides along it), else it goes
      // back to where it was sideways; then onto whatever is there.
      if (!slideAlongWall(s, field, i)) {
        x[i * 3] = s.prev[i * 3]!;
        x[i * 3 + 2] = s.prev[i * 3 + 2]!;
      }
      touching[i] = 1;
      h = supportHeight(field, x[i * 3]!, x[i * 3 + 2]!);
      if (!Number.isFinite(h) || x[i * 3 + 1]! - r >= h) continue;
      if (h - (x[i * 3 + 1]! - r) > STEP_UP) {
        // Inside a surface where it was too (it started there or was pushed in by the links): it only meets the floor.
        s.under[i] = 1;
        continue;
      }
    }
    x[i * 3 + 1] = h + r;
    touching[i] = 1;
  }
}

function step(s: State, field: SupportField, dt: number, touching: Uint8Array, damping: number): void {
  const x = s.x;
  const prev = s.prev;
  const maxStep = MAX_SPEED * dt;
  for (let i = 0; i < POINT_COUNT * 3; i++) {
    let v = (x[i]! - prev[i]!) * (1 - damping);
    if (v > maxStep) v = maxStep;
    else if (v < -maxStep) v = -maxStep;
    prev[i] = x[i]!;
    x[i] = x[i]! + v + (i % 3 === 1 ? GRAVITY * dt * dt : 0);
  }
  touching.fill(0);
  for (let it = 0; it < ITERATIONS; it++) {
    LINKS.forEach(([a, b], k) => solveDistance(s, a, b, s.rest[k]!, s.rest[k]!));
    BRACES.forEach(([a, b], k) => solveDistance(s, a, b, s.brace[k]! * 0.97, s.brace[k]! * 1.03));
    HINGES.forEach(([a, , c], k) => solveDistance(s, a, c, s.hinge[k * 2]!, s.hinge[k * 2 + 1]!, HINGE_STIFFNESS));
    solveLimits(x, prev, s.inv, s.limits, HINGE_STIFFNESS, s.contact);
    solveSelfCollision(x, s.inv, s.clear);
    solveSupport(s, field, touching);
  }
  // Friction: a touching point loses most of its sliding motion (and some of its bounce: resting contact).
  for (let i = 0; i < POINT_COUNT; i++) {
    if (!touching[i]) continue;
    // Static friction: a slow slide sticks (gravity turned sideways by the joint limits does not make it crawl).
    if (Math.hypot(x[i * 3]! - prev[i * 3]!, x[i * 3 + 2]! - prev[i * 3 + 2]!) < STATIC_SLIDE) {
      x[i * 3] = prev[i * 3]!;
      x[i * 3 + 2] = prev[i * 3 + 2]!;
    }
    for (let c = 0; c < 3; c++) {
      const j = i * 3 + c;
      prev[j] = prev[j]! + (x[j]! - prev[j]!) * (c === 1 ? CONTACT_DAMPING : FRICTION);
    }
  }
  s.contact.set(touching);
}

/** Bakes the ragdoll from its start until it settles (frames at BAKE_FPS; the last frame repeats past `settledAt`). */
export function bakeRagdoll(input: RagdollInput): RagdollBake {
  const n = POINT_COUNT * 3;
  const x = new Float64Array(n);
  const prev = new Float64Array(n);
  const dt = 1 / (BAKE_FPS * SUBSTEPS);
  for (let i = 0; i < n; i++) x[i] = Number(input.start[i] ?? 0);
  const before = input.previous;
  const push = input.push ?? [0, 0, 0];
  for (let i = 0; i < POINT_COUNT; i++) {
    for (let c = 0; c < 3; c++) {
      const j = i * 3 + c;
      // Velocity from the clip (one 30 Hz frame back), a push, and a tiny seeded nudge (perfect balance never falls).
      let v = before ? (x[j]! - Number(before[j] ?? x[j]!)) * BAKE_FPS : 0;
      if (!Number.isFinite(v)) v = 0;
      v = Math.min(MAX_SPEED, Math.max(-MAX_SPEED, v + push[c]! + (c === 1 ? 0 : (hash01(input.seed, j) - 0.5) * 0.04)));
      prev[j] = x[j]! - v * dt;
    }
  }
  const inv = new Float64Array(POINT_COUNT);
  for (let i = 0; i < POINT_COUNT; i++) inv[i] = 1 / MASSES[i]!;
  const rest = new Float64Array(LINKS.map(([a, b]) => dist(x, a, b)));
  const brace = new Float64Array(BRACES.map(([a, b]) => dist(x, a, b)));
  // Joint limits and clearances widened to the start (a natural start pose must not jump).
  const hinge = hingeSpans(x);
  const limits = prepareLimits(x);
  const clear = selfClearances(x);
  const under = new Uint8Array(POINT_COUNT);
  for (let i = 0; i < POINT_COUNT; i++) {
    const h = supportHeight(input.support, x[i * 3]!, x[i * 3 + 2]!);
    if (!Number.isFinite(h) || h - (x[i * 3 + 1]! - POINT_RADII[i]!) > STEP_UP) under[i] = 1;
  }
  const state: State = { x, prev, inv, rest, brace, hinge, limits, clear, under, contact: new Uint8Array(POINT_COUNT) };
  // The start pose must rest on the support (a pose that dips into it would jump); the velocity is kept.
  const touching = new Uint8Array(POINT_COUNT);
  const before0 = new Float64Array(x);
  solveSupport(state, input.support, touching);
  for (let i = 0; i < n; i++) prev[i] = prev[i]! + (x[i]! - before0[i]!);

  const seconds = Math.min(MAX_BAKE_S, Math.max(0.2, input.seconds ?? MAX_BAKE_S));
  const total = Math.round(seconds * BAKE_FPS) + 1;
  const frames = new Float32Array(total * n);
  for (let i = 0; i < n; i++) frames[i] = x[i]!;
  let still = 0;
  let settledFrame = total - 1;
  let last = new Float64Array(x);
  let f = 1;
  // Settling help: a body that has nearly stopped (limits and contacts fighting) is damped harder until it rests.
  let damping = DAMPING;
  for (; f < total; f++) {
    for (let s = 0; s < SUBSTEPS; s++) step(state, input.support, dt, touching, damping);
    let moved = 0;
    for (let i = 0; i < POINT_COUNT; i++) {
      moved = Math.max(moved, Math.hypot(x[i * 3]! - last[i * 3]!, x[i * 3 + 1]! - last[i * 3 + 1]!, x[i * 3 + 2]! - last[i * 3 + 2]!));
    }
    last = new Float64Array(x);
    for (let i = 0; i < n; i++) frames[f * n + i] = x[i]!;
    // After LATE_S a slow creep (limp limbs sliding off a seat edge) also counts as rest: the body stops there.
    still = moved < STILL || (f / BAKE_FPS > LATE_S && moved < LATE_STILL) ? still + 1 : 0;
    damping = moved < SLOW ? Math.min(MAX_DAMPING, damping + DAMPING_RAMP) : Math.max(DAMPING, damping - DAMPING_RAMP);
    if (still >= STILL_FRAMES) {
      settledFrame = f;
      break;
    }
  }
  for (let g = f + 1; g < total; g++) frames.copyWithin(g * n, f * n, (f + 1) * n);
  return { fps: BAKE_FPS, frames, count: total, settledAt: Math.min(settledFrame, total - 1) / BAKE_FPS };
}

/** The points at `s` seconds after the start (linear between frames; held past the end) into `out`. */
export function sampleBake(bake: RagdollBake, s: number, out: Float32Array): Float32Array {
  const n = POINT_COUNT * 3;
  const f = Math.min(bake.count - 1, Math.max(0, s * bake.fps));
  const a = Math.floor(f);
  const b = Math.min(bake.count - 1, a + 1);
  const u = f - a;
  for (let i = 0; i < n; i++) {
    const va = bake.frames[a * n + i]!;
    out[i] = va + (bake.frames[b * n + i]! - va) * u;
  }
  return out;
}

/** A stable key of a bake's input (positions to the millimetre, the support field, the seed). */
export function ragdollKey(input: RagdollInput): string {
  let h = 2166136261;
  const mix = (v: number): void => {
    h = Math.imul(h ^ (Math.round(v * 1000) | 0), 16777619);
  };
  for (let i = 0; i < POINT_COUNT * 3; i++) mix(Number(input.start[i] ?? 0));
  if (input.previous) for (let i = 0; i < POINT_COUNT * 3; i++) mix(Number(input.previous[i] ?? 0));
  const f = input.support;
  [f.x0, f.z0, f.cell, f.nx, f.nz, Number.isFinite(f.outside) ? f.outside : 99, f.floor].forEach(mix);
  for (const v of f.heights) mix(Number.isFinite(v) ? v : 99);
  mix(input.seed);
  for (const v of input.push ?? [0, 0, 0]) mix(v);
  mix(input.seconds ?? MAX_BAKE_S);
  return (h >>> 0).toString(36);
}
