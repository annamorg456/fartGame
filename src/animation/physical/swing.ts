// Pendulum arm swing and head bob (ANQ3, SPEC §44.6): windowed spring filters like FLESH1's (springs/weights.ts: the
// offset at the end of a window that starts at rest is a dot product with fixed weights), so a pure function of the
// scene time.
//   - the root path (the character's transform keys: walks across the room, turns, keyed jumps), sampled over the
//     last 1.2 s and expressed in the character's frame at t: the arms hang like pendulums (they lag when the body
//     starts, stops or turns) and the chest twists a little behind a turn;
//   - the chest (the FLESH1 chest anchors from the shared pose ring, root space, the 0.6 s FLESH1 window): the head
//     bobs behind the chest's vertical and forward motion (sits, stands, bounces in the clips).
// Steady motion (constant speed) leaves no lag. Pure: no three.js.
import { type SpringShape, springWeights } from '../../character/springs/weights.ts';
import { addRotation, type Euler3 } from './responses.ts';

/** Grid rate of the filter samples (Hz). */
export const SWING_RATE = 30;
/** Root path window (s) and its samples. */
export const ROOT_WINDOW_S = 1.2;
const ROOT_STEPS = Math.round(ROOT_WINDOW_S * SWING_RATE);

/** An arm hangs like a ~0.55 m pendulum; the chest twist and the head answer faster. */
export const ARM_SWING: SpringShape = { freq: 0.95, damping: 0.24 };
export const TORSO_TWIST: SpringShape = { freq: 1.5, damping: 0.42 };
export const HEAD_BOB: SpringShape = { freq: 2.6, damping: 0.32 };

const ARM_LENGTH = 0.55;
const NECK_LENGTH = 0.14;
const DEG = 180 / Math.PI;
/** No term turns a bone further than this (degrees). */
const MAX_SWING_DEG = 18;

/** The character's root at a scene time: world position and yaw (radians about +Y). */
export interface RootSample {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export type RootPath = (t: number) => RootSample;

/** Lag of the hanging mass behind the root, in the character's frame at t (m; yaw in radians). */
export interface RootLag {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

const ZERO_LAG: RootLag = { x: 0, y: 0, z: 0, yaw: 0 };

const wrap = (a: number): number => {
  let v = a;
  while (v > Math.PI) v -= 2 * Math.PI;
  while (v < -Math.PI) v += 2 * Math.PI;
  return v;
};

/** Σ w[j] · (s[j] − s[0]) over one channel of a window. */
function weighted(weights: Float64Array, s: ArrayLike<number>): number {
  const ref = s[0]!;
  let e = 0;
  for (let j = 1; j < weights.length; j++) e += weights[j]! * (s[j]! - ref);
  return e;
}

/**
 * The spring lag behind the root path over the window that ends at t (samples every 1/30 s before t, clamped at 0:
 * before the scene starts the root rests where it is at 0). Null path = no lag.
 */
export function rootLag(path: RootPath | null, t: number): RootLag {
  if (!path) return ZERO_LAG;
  const n = ROOT_STEPS + 1;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  const zs = new Float64Array(n);
  const yaws = new Float64Array(n);
  const now = path(Math.max(0, t));
  const c = Math.cos(now.yaw);
  const s = Math.sin(now.yaw);
  let unwrapped = 0;
  let lastRaw = 0;
  let moved = false;
  for (let j = 0; j < n; j++) {
    const at = Math.max(0, t - (ROOT_STEPS - j) / SWING_RATE);
    const p = j === ROOT_STEPS ? now : path(at);
    const dx = p.x - now.x;
    const dz = p.z - now.z;
    // World → character frame at t (yaw about +Y: the character's +Z is (sin yaw, 0, cos yaw) in world).
    xs[j] = c * dx - s * dz;
    zs[j] = s * dx + c * dz;
    ys[j] = p.y - now.y;
    // Unwrapped yaw (a turn past ±180° keeps counting).
    unwrapped = j === 0 ? 0 : unwrapped + wrap(p.yaw - lastRaw);
    lastRaw = p.yaw;
    yaws[j] = unwrapped;
    if (!moved && (Math.abs(dx) > 1e-6 || Math.abs(dz) > 1e-6 || Math.abs(ys[j]!) > 1e-6 || Math.abs(wrap(p.yaw - now.yaw)) > 1e-6)) moved = true;
  }
  if (!moved) return ZERO_LAG;
  const h = 1 / SWING_RATE;
  const arm = springWeights(n, h, ARM_SWING);
  const twist = springWeights(n, h, TORSO_TWIST);
  return { x: weighted(arm, xs), y: weighted(arm, ys), z: weighted(arm, zs), yaw: weighted(twist, yaws) };
}

/** Head bob lag (m, root space: y up, z forward) of the head behind the chest over a window of chest samples. */
export function chestLag(window: ReadonlyArray<readonly [number, number]> | null): { y: number; z: number } {
  if (!window || window.length < 3) return { y: 0, z: 0 };
  const w = springWeights(window.length, 1 / SWING_RATE, HEAD_BOB);
  const ys = window.map((s) => s[0]);
  const zs = window.map((s) => s[1]);
  return { y: weighted(w, ys), z: weighted(w, zs) };
}

const clampDeg = (v: number): number => Math.min(MAX_SWING_DEG, Math.max(-MAX_SWING_DEG, v));

/**
 * The swing rotations into `out`: arms from the root lag (a forward start swings them back: + X; a lag to the left
 * swings them left: + Z), the chest twisting behind a turn, the head nodding behind the chest. `gain` = physicality /
 * default; `arms` and `head` = the share keyed layers leave free.
 */
export function addSwing(out: Map<string, Euler3>, root: RootLag, chest: { y: number; z: number }, gain: number, arms = 1, head = 1): void {
  if (!(gain > 0)) return;
  const back = clampDeg((-root.z / ARM_LENGTH) * DEG * gain) * arms;
  const side = clampDeg((root.x / ARM_LENGTH) * DEG * gain) * arms;
  if (back !== 0 || side !== 0) {
    addRotation(out, 'upperarm_l', [back, 0, side]);
    addRotation(out, 'upperarm_r', [back, 0, side]);
    addRotation(out, 'lowerarm_l', [back * 0.35, 0, side * 0.3]);
    addRotation(out, 'lowerarm_r', [back * 0.35, 0, side * 0.3]);
  }
  const twist = clampDeg(root.yaw * DEG * 0.35 * gain);
  if (twist !== 0) {
    addRotation(out, 'spine_02', [0, twist * 0.4, 0]);
    addRotation(out, 'spine_03', [0, twist * 0.6, 0]);
  }
  // The head lags down when the chest rises (it nods forward: + X), back when the chest moves forward.
  const nod = clampDeg(((-(chest.y + root.y) + chest.z) / NECK_LENGTH) * DEG * 0.35 * gain) * head;
  if (nod !== 0) {
    addRotation(out, 'neck_01', [nod * 0.4, 0, 0]);
    addRotation(out, 'head', [nod * 0.6, 0, 0]);
  }
}
