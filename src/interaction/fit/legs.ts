// Leg fit (SPEC §43.1, QR1): where the ankles go for each leg mode, in seat space (x = left, y = up, z = forward,
// origin on the seat point), from the posed hips and the measured support. Feet down plants the feet on the floor (or
// a rung / footrest) with the knee angle following the seat height; on low seats (the knees would rise above the hips
// by more than LOW_MARGIN of the leg length) Auto switches to knees up, legs straight or cross-legged, and on high
// seats the legs dangle with a slow deterministic swing. On characters the legs straddle the base or go to one side
// by its width, or (a lap) side by side with the shins in front of the base's knees. The viewport turns the targets
// into two-bone IK (interaction/ik/twoBone.ts, hinge-aware: the knee bends in its own plane). Pure.
import type { AttachmentPose } from '../attachment/model.ts';
import type { LegMode } from './layer.ts';
import type { Support, Vec3 } from './support.ts';

export type Side = 'l' | 'r';

/** How the foot is turned after the IK. flat: sole parallel to the floor; local: follows the shin (toes up when the
 * legs are straight); keep: the clip's world orientation. */
export type FootMode = 'flat' | 'local' | 'keep';

export interface LegTarget {
  /** Ankle target (seat space). */
  ankle: Vec3;
  /** Where the knee should point (seat space point; the IK bends toward it). */
  pole: Vec3;
  foot: FootMode;
  /** The toes (ball) stay at or above this seat-space height: the foot turns up about the ankle when they would not. */
  toeMinY?: number;
  /** Which way the toes point on the floor (seat space): a foot that points the other way is turned at the ankle first. */
  toeDir?: Vec3;
}

/** Posed leg in seat space plus its measured lengths. */
export interface LegJoints {
  hip: Vec3;
  knee: Vec3;
  ankle: Vec3;
}

export interface LegDims {
  thigh: number;
  shin: number;
  /** Ankle joint height above the sole when the foot is flat (m). */
  ankleHeight: number;
  /** Shin capsule radius (heels resting on a surface). */
  shinRadius: number;
}

/** Knees rising above the hips by more than this × leg length means a low seat. */
export const LOW_MARGIN = 0.06;
/** Above this rise (× leg length) the legs go straight out instead of knees up. */
export const STRAIGHT_RISE = 0.22;
/** Seats this low (× leg length) count as the floor: cross-legged. */
export const FLOOR_SEAT = 0.07;
/** Shins may tilt forward this far before the knees have to rise. */
export const SHIN_TILT = (35 * Math.PI) / 180;
/** Thighs may slope down this far over the seat edge to reach the floor. */
export const THIGH_SLOPE = (20 * Math.PI) / 180;
/** Extra reach of pointed toes (× leg length). */
export const TOE_REACH = 0.06;
/** Dangling: swing amplitude (rad) and frequency (Hz). */
export const SWING_AMPLITUDE = (7 * Math.PI) / 180;
export const SWING_HZ = 0.4;

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);

/** Leg lengths from a posed leg. */
export function legDims(leg: LegJoints, scale: number, shinRadius: number): LegDims {
  return { thigh: len(sub(leg.knee, leg.hip)), shin: len(sub(leg.ankle, leg.knee)), ankleHeight: 0.07 * scale, shinRadius };
}

export interface ModeInput {
  /** Hip joint height above the seat surface (seat space y of the hips minus seatY). */
  hipY: number;
  /** Seat height above the floor under the feet (m), Infinity when there is no floor. */
  seatHeight: number;
  /** Height of a rung / footrest above the floor, or null. */
  footRest: number | null;
  dims: LegDims;
  family: AttachmentPose;
}

/** How far the hips are above the ankle of a flat foot on a surface `below` m under the seat. */
const drop = (input: ModeInput, below: number): number => input.hipY + below - input.dims.ankleHeight;

/** The largest hip-to-ankle drop a seated leg reaches with a flat (or pointed) foot. */
export function legReach(dims: LegDims): number {
  return dims.shin + dims.thigh * Math.sin(THIGH_SLOPE) + TOE_REACH * (dims.thigh + dims.shin);
}

/** How far the knees rise above the hips with the feet flat on a surface `below` m under the seat (≤ 0: they don't). */
export function kneeRise(input: ModeInput, below: number): number {
  return input.dims.shin * Math.cos(SHIN_TILT) - drop(input, below);
}

/** Auto: the leg mode for a seat (SPEC §43.1). */
export function chooseLegMode(input: ModeInput): LegMode {
  if (input.family === 'sit-cross-legged') return 'cross-legged';
  const L = input.dims.thigh + input.dims.shin;
  const reach = legReach(input.dims);
  const rest = input.footRest !== null && Number.isFinite(input.seatHeight) ? input.seatHeight - input.footRest : null;
  if (!Number.isFinite(input.seatHeight)) return 'dangling';
  if (drop(input, input.seatHeight) > reach) {
    // Feet off the floor: a rung or footrest in reach takes them, else they dangle.
    return rest !== null && rest > 0 && drop(input, rest) <= reach ? 'feet-down' : 'dangling';
  }
  if (input.family === 'sit-legs-dangling') return 'feet-down';
  const rise = kneeRise(input, input.seatHeight);
  if (rise <= LOW_MARGIN * L) return 'feet-down';
  if (input.seatHeight < FLOOR_SEAT * L) return 'cross-legged';
  if (rise > STRAIGHT_RISE * L) return 'legs-straight';
  return 'knees-up';
}

export interface LegContext {
  side: Side;
  leg: LegJoints;
  dims: LegDims;
  support: Support;
  /** Scene time (s), for the dangling swing. */
  t: number;
  /** Stable 0–1 phase per character (the two legs swing out of step). */
  phase?: number;
}

/** Feet down: the knee follows the seat height, the foot is flat on the floor (or the rung / footrest). */
function feetDown(ctx: LegContext, surfaceY: number): LegTarget {
  const { hip } = ctx.leg;
  const { thigh, shin, ankleHeight } = ctx.dims;
  const ankleY = surfaceY + ankleHeight;
  const D = hip[1] - ankleY;
  let phi = 0;
  let beta = 0;
  const c = D / shin;
  if (c >= 1) {
    phi = Math.asin(Math.min(Math.sin(THIGH_SLOPE), (D - shin) / thigh));
  } else if (c >= Math.cos(SHIN_TILT)) {
    beta = Math.acos(c);
  } else {
    beta = SHIN_TILT;
    phi = -Math.asin(Math.min(1, (shin * Math.cos(SHIN_TILT) - D) / thigh));
  }
  const spread = 1.15;
  const knee: Vec3 = [hip[0] * spread, hip[1] - thigh * Math.sin(phi), hip[2] + thigh * Math.cos(phi)];
  const ankle: Vec3 = [hip[0] * spread, ankleY, knee[2] + shin * Math.sin(beta)];
  return { ankle, pole: add(knee, [0, 0.1, 0.3]), foot: 'flat' };
}

/** Knees up: the feet flat near the seat (on the floor of a low seat, else on the seat), knees high. */
function kneesUp(ctx: LegContext): LegTarget {
  const { hip } = ctx.leg;
  const { thigh, shin, ankleHeight } = ctx.dims;
  const { support } = ctx;
  const below = support.floorY !== null ? support.seatY - support.floorY : Infinity;
  const surfaceY = below < shin * 0.6 && support.floorY !== null ? support.floorY : support.seatY;
  const z = Math.min(hip[2] + thigh * 0.7, hip[2] + 0.9 * (thigh + shin));
  const ankle: Vec3 = [hip[0] * 1.1, surfaceY + ankleHeight, z];
  return { ankle, pole: [hip[0] * 1.2, hip[1] + thigh, hip[2] + thigh * 0.6], foot: 'flat' };
}

/** Legs straight: heels on the seat when it is deep enough, else on the floor, toes up. */
function legsStraight(ctx: LegContext): LegTarget {
  const { hip } = ctx.leg;
  const { thigh, shin, shinRadius } = ctx.dims;
  const { support } = ctx;
  const L = (thigh + shin) * 0.98;
  const onSeat = support.depth >= hip[2] + L * 0.9 || support.floorY === null;
  const surfaceY = onSeat || support.floorY === null ? support.seatY : support.floorY;
  const y = surfaceY + shinRadius * 1.1;
  const dy = Math.min(L * 0.95, Math.max(0, hip[1] - y));
  const ankle: Vec3 = [hip[0] * 1.2, hip[1] - dy, hip[2] + Math.sqrt(Math.max(0, L * L - dy * dy))];
  return { ankle, pole: [hip[0] * 1.2, hip[1] + thigh, hip[2] + thigh], foot: 'local' };
}

/** Cross-legged: the right shin crosses in front of the left one by this much (× thigh), so the shins stack. */
export const CROSS_STAGGER = 0.3;

/**
 * Cross-legged: each ankle crosses in front of the other hip on the seat surface, the knees out to the side and up
 * (the pole above the knee: a low, wide pole rolled the thighs outward past 85°), the right shin in front of the left.
 * The toes stay on the seat, not through it.
 */
function crossLegged(ctx: LegContext): LegTarget {
  const { hip } = ctx.leg;
  const { thigh, ankleHeight } = ctx.dims;
  const sign = ctx.side === 'l' ? 1 : -1;
  const seatY = ctx.support.seatY;
  const stagger = ctx.side === 'r' ? CROSS_STAGGER * thigh : 0;
  const ankle: Vec3 = [-sign * Math.abs(hip[0]) * 0.85, seatY + ankleHeight * 0.8, hip[2] + thigh * 0.7 + stagger];
  const pole: Vec3 = [sign * (Math.abs(hip[0]) + thigh * 0.6), hip[1] + thigh * 0.5, hip[2] + thigh * 0.6];
  return { ankle, pole, foot: 'local', toeMinY: seatY + ankleHeight * 0.15 };
}

/** Dangling: the thigh over the seat edge, the shin hanging with a slow swing, never through the floor. */
function dangling(ctx: LegContext): LegTarget {
  const { hip } = ctx.leg;
  const { thigh, shin, ankleHeight } = ctx.dims;
  const phase = (ctx.phase ?? 0) * Math.PI * 2 + (ctx.side === 'l' ? 0 : 2.1);
  const phi = (8 * Math.PI) / 180;
  const knee: Vec3 = [hip[0] * 1.05, hip[1] - thigh * Math.sin(phi), hip[2] + thigh * Math.cos(phi)];
  let beta = (8 * Math.PI) / 180 + SWING_AMPLITUDE * Math.sin(2 * Math.PI * SWING_HZ * ctx.t + phase);
  let ankle: Vec3 = [knee[0], knee[1] - shin * Math.cos(beta), knee[2] + shin * Math.sin(beta)];
  const floor = ctx.support.floorY;
  if (floor !== null && ankle[1] < floor + ankleHeight + 0.02) {
    // Forced dangling over a low floor: the shin swings back under the seat instead of into the floor.
    const c = Math.min(1, Math.max(-1, (knee[1] - floor - ankleHeight - 0.02) / shin));
    beta = -Math.acos(c);
    ankle = [knee[0], knee[1] - shin * Math.cos(beta), knee[2] + shin * Math.sin(beta)];
  }
  return { ankle, pole: add(knee, [0, 0.05, 0.3]), foot: 'keep' };
}

/** The ankle target of one leg for a resolved mode. */
export function legTarget(mode: LegMode, ctx: LegContext): LegTarget {
  const { support } = ctx;
  switch (mode) {
    case 'feet-down': {
      const reach = legReach(ctx.dims);
      const hip = ctx.leg.hip[1];
      const toFloor = support.floorY !== null ? hip - support.floorY - ctx.dims.ankleHeight : Infinity;
      const surface = toFloor <= reach || support.footRestY === null ? support.floorY : support.footRestY;
      return feetDown(ctx, surface ?? support.seatY - (ctx.dims.thigh + ctx.dims.shin));
    }
    case 'knees-up':
      return kneesUp(ctx);
    case 'legs-straight':
      return legsStraight(ctx);
    case 'cross-legged':
      return crossLegged(ctx);
    case 'dangling':
      return dangling(ctx);
    case 'kneeling':
      return kneelTarget(ctx, 0, ctx.support.floorY ?? ctx.support.seatY);
    case 'crouching':
      return kneelTarget(ctx, 0, ctx.support.floorY ?? ctx.support.seatY, true);
  }
}

/** Crouching: how straight the leg is wanted (of its length), and how far behind the hip the foot may go for it (m). */
const TUCK_REACH = 0.88;
const TUCK_BACK = 0.12;

/**
 * Kneeling (follow-up #64): the knee down on the support at `groundY` (seat space), outside `baseHalfWidth` when it
 * kneels astride a character, a little ahead of the hip as far as the thigh reaches; the shin back along the support
 * behind it, the toes pointing back (the foot follows the shin). `tuck` (the crouching mode): the foot flat on the
 * surface right under the hip instead, the knee bent forward (toward the pole), off the surface.
 */
export function kneelTarget(ctx: LegContext, baseHalfWidth: number, groundY: number, tuck = false): LegTarget {
  const { hip } = ctx.leg;
  const { thigh, shin, shinRadius } = ctx.dims;
  const sign = ctx.side === 'l' ? 1 : -1;
  const x = sign * Math.max(Math.abs(hip[0]) + 0.02, baseHalfWidth + shinRadius * 1.3 + 0.03);
  // Aimed a little under the knee joint so the knee ends on the surface (the IK leaves it a few cm high otherwise).
  const kneeY = groundY + shinRadius * 0.3;
  const dx = x - hip[0];
  const drop = Math.max(0, hip[1] - kneeY);
  // Follow-up #64: the knee goes up to 0.65 of the thigh ahead of the hip (her hips pushed back, the knees well bent).
  const ahead = Math.min(thigh * 0.65, Math.sqrt(Math.max(0, thigh * thigh - dx * dx - drop * drop)));
  if (tuck) {
    // The foot flat on the surface right under the hip, the knee bent forward (not splayed out): a natural bent-over
    // stance when the hips are high, a squat with the heels down when they are low.
    // Long legs for how low her hips are: the feet further back, so her thighs stand steep under her as the film's shorter
    // legs do (under the hip the knees went far ahead and the thighs flattened her bottom).
    const ankleY = groundY + ctx.dims.ankleHeight;
    const want = TUCK_REACH * (thigh + shin);
    const behind = Math.sqrt(Math.max(0, want * want - (hip[1] - ankleY) ** 2 - dx * dx));
    const ankle: Vec3 = [x * 0.97, ankleY, hip[2] - Math.min(TUCK_BACK, Math.max(0.04, behind))];
    // The toes the way the knee bends, a little out (the kneeling clips rest the insteps on the floor, toes back: kept,
    // the flat foot pointed behind her, sole up: the user's all fours, 2026-11-30).
    return { ankle, pole: [x * 1.1, hip[1] - 0.1, hip[2] + thigh], foot: 'flat', toeDir: [sign * 0.22, 0, 1] };
  }
  const kneeZ = hip[2] + ahead;
  // W5: the ankle 1.15 shin radii up (0.9 put the tips of toes pointing back along the floor 2.2 cm under it).
  const ankle: Vec3 = [x * 0.97, groundY + shinRadius * 1.15, kneeZ - shin * 0.95];
  return { ankle, pole: [x * 1.15, kneeY - 0.1, kneeZ + thigh], foot: 'local' };
}

/** Blend of two targets (keyed mode changes). */
export function blendTargets(a: LegTarget, b: LegTarget, w: number): LegTarget {
  const lerp = (p: Vec3, q: Vec3): Vec3 => [p[0] + (q[0] - p[0]) * w, p[1] + (q[1] - p[1]) * w, p[2] + (q[2] - p[2]) * w];
  const near = w < 0.5 ? a : b;
  return { ankle: lerp(a.ankle, b.ankle), pole: lerp(a.pole, b.pole), foot: near.foot, ...(near.toeMinY === undefined ? {} : { toeMinY: near.toeMinY }), ...(near.toeDir ? { toeDir: near.toeDir } : {}) };
}

// ── On characters ─────────────────────────────────────────────────────────────────────────────────────────────────

/** Straddling the base, both legs to one side, or (a lap) side by side over the base's knees. */
export type StraddleChoice = 'straddle' | 'side' | 'together';

/** The widest base a rider straddles comfortably: the hips plus the thighs spread by 40° each side (m). */
export function maxStraddleHalfWidth(hipHalfWidth: number, thigh: number): number {
  return hipHalfWidth + thigh * Math.sin((40 * Math.PI) / 180);
}

/** Straddle the base when it is narrow enough at the seat, else both legs to one side (side-saddle). */
export function straddleChoice(baseHalfWidth: number, hipHalfWidth: number, thigh: number): StraddleChoice {
  return baseHalfWidth <= maxStraddleHalfWidth(hipHalfWidth, thigh) ? 'straddle' : 'side';
}

/**
 * Leg target on a character: straddling, each leg goes down outside the base's half-width; side-saddle, both legs
 * hang on `sideOf` (the rider's left or right), knees together; together (a lap), the legs hang side by side about hip
 * width apart, the shins in front of `front` (the front of the base's knees, seat-space z).
 */
export function rideTarget(choice: StraddleChoice, ctx: LegContext, baseHalfWidth: number, sideOf: Side = 'l', front = -Infinity): LegTarget {
  const { hip } = ctx.leg;
  const { thigh, shin, shinRadius } = ctx.dims;
  const sign = ctx.side === 'l' ? 1 : -1;
  if (choice === 'together') {
    const x = sign * Math.max(shinRadius * 1.1, Math.abs(hip[0]) * 0.9);
    const z = Math.max(hip[2] + thigh * 0.35, front + shinRadius + 0.02);
    const ankle: Vec3 = [x, hip[1] - (thigh * 0.45 + shin * 0.85), z];
    return { ankle, pole: [x, hip[1], hip[2] + thigh * 1.2], foot: 'keep' };
  }
  if (choice === 'straddle') {
    const x = sign * Math.max(Math.abs(hip[0]), baseHalfWidth + shinRadius + 0.03);
    const ankle: Vec3 = [x, hip[1] - (thigh * 0.45 + shin * 0.85), hip[2] + thigh * 0.35];
    return { ankle, pole: [x * 1.6, hip[1], hip[2] + thigh], foot: 'keep' };
  }
  const out = sideOf === 'l' ? 1 : -1;
  const x = out * (baseHalfWidth + shinRadius + 0.03) + sign * shinRadius * 1.2;
  const ankle: Vec3 = [x, hip[1] - (thigh * 0.4 + shin * 0.85), hip[2] + thigh * 0.3 + (ctx.side === (sideOf === 'l' ? 'r' : 'l') ? 0.04 : 0)];
  return { ankle, pole: [out * (baseHalfWidth + thigh), hip[1], hip[2] + thigh], foot: 'keep' };
}

/** Distance an ankle target is out of reach of the hip (0 when reachable). */
export function reachShortfall(hip: Vec3, target: Vec3, dims: LegDims): number {
  return Math.max(0, len(sub(target, hip)) - (dims.thigh + dims.shin));
}
