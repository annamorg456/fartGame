// Seat space and the ray helpers of the support measurement (SPEC §43.1, QR1): seat space ↔ world, the first hit facing
// a direction, the surface straight down, the room floor plane under a point, and the level frame lying is measured in.
// Shared by support.ts (seated) and supportLying.ts (lying). Pure (no three.js scene access).
import type { CastRay, RayHit } from '../attachment/autoPlace.ts';

export type Vec3 = [number, number, number];

/** Seat space: origin on the seat point, x = the character's left, y = up (surface normal), z = forward (facing). */
export interface SeatSpace {
  origin: Vec3;
  left: Vec3;
  up: Vec3;
  forward: Vec3;
}

export interface MeasureInput {
  /** Rays against the target's meshes only (the character's own body is never in it). */
  cast: CastRay;
  space: SeatSpace;
  /** World height of the room floor plane, or null (no room). */
  floorWorldY: number | null;
  /** Standing height of the character (m). */
  height: number;
  /** Measure the inner walls (sit inside, crouch inside, head through hole). */
  inside?: boolean;
  /**
   * The target's own horizontal axes in world (its local X and Z): the inner walls are measured along them, so a box
   * turned against the character is clamped against its real walls, not oblique distances. Default: the seat axes.
   */
  wallAxes?: readonly [Vec3, Vec3];
  /** World height of the target's rim (hollow props): above it the walls hold nothing in. */
  wallTop?: number;
}

/** Nothing further below than this counts as the floor (m). */
export const FAR_FLOOR = 3;
/** Lying frames tilted up to this much from world up are measured level (rad). */
export const MAX_LEVEL_TILT = (20 * Math.PI) / 180;

export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const mul = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** Unit horizontal (x–z) part of a vector, or null when it is (nearly) vertical. */
export function horizontalUnit(v: Vec3): Vec3 | null {
  const l = Math.hypot(v[0], v[2]);
  return l > 1e-6 ? [v[0] / l, 0, v[2] / l] : null;
}

/** Seat space → world point. */
export function toWorld(space: SeatSpace, p: Vec3): Vec3 {
  return add(add(add(space.origin, mul(space.left, p[0])), mul(space.up, p[1])), mul(space.forward, p[2]));
}

/** Seat space → world direction. */
export function dirToWorld(space: SeatSpace, d: Vec3): Vec3 {
  return add(add(mul(space.left, d[0]), mul(space.up, d[1])), mul(space.forward, d[2]));
}

/** World point → seat space. */
export function toSeat(space: SeatSpace, w: Vec3): Vec3 {
  const d = sub(w, space.origin);
  return [dot(d, space.left), dot(d, space.up), dot(d, space.forward)];
}

/** World direction → seat space. */
export function dirToSeat(space: SeatSpace, d: Vec3): Vec3 {
  return [dot(d, space.left), dot(d, space.up), dot(d, space.forward)];
}

/** Body scale: standing height / 1.7 (1 for implausible heights). */
export const scaleOf = (height: number): number => (height > 0.3 ? height / 1.7 : 1);

/**
 * The same origin with world up and the seat's left turned level (a bed's lay-back frame is tilted a few degrees to
 * rest the head on the pillow; a flat mattress read in it seemed to fall away toward the head and rise toward the
 * feet). Frames tilted more than MAX_LEVEL_TILT are kept as they are.
 */
export function levelSpace(space: SeatSpace): SeatSpace {
  if (space.up[1] < Math.cos(MAX_LEVEL_TILT)) return space;
  const left = horizontalUnit(space.left);
  if (!left) return space;
  return { origin: space.origin, left, up: [0, 1, 0], forward: [-left[2], 0, left[0]] };
}

/** The first hit with a normal toward `facing` (within 60°) of a seat-space ray; distance along the ray. */
export function firstFacing(input: MeasureInput, from: Vec3, dir: Vec3, far: number, facing: Vec3, minDot = 0.5): (RayHit & { seat: Vec3 }) | null {
  const { space } = input;
  const hits = input.cast(toWorld(space, from), dirToWorld(space, dir), far);
  const want = dirToWorld(space, facing);
  for (const hit of hits) {
    if (dot(hit.normal, want) < minDot && dot(hit.normal, want) > -minDot) continue;
    // Faces seen from behind still block (double-sided furniture shells): accept either side.
    return { ...hit, seat: toSeat(space, hit.point) };
  }
  return null;
}

/** Seat-space y of the floor plane straight below a seat-space point (null when there is no floor or it is above). */
export function floorBelow(input: MeasureInput, at: Vec3): number | null {
  if (input.floorWorldY === null) return null;
  const { space } = input;
  const w = toWorld(space, at);
  const down = dirToWorld(space, [0, -1, 0]);
  if (down[1] > -0.2) return null;
  const t = (input.floorWorldY - w[1]) / down[1];
  if (!(t >= 0) || t > FAR_FLOOR) return null;
  return at[1] - t;
}

/** Height of the surface hit straight down at (x, z) from `top` (seat space y), or null. */
export function surfaceAt(input: MeasureInput, x: number, z: number, top: number, far: number): number | null {
  const hit = firstFacing(input, [x, top, z], [0, -1, 0], far, [0, 1, 0]);
  return hit ? hit.seat[1] : null;
}

/** The target's surface straight down at (x, z) from `top`, else the room floor plane when it is within `far`. */
export function groundAt(input: MeasureInput, x: number, z: number, top: number, far: number): number | null {
  const hit = surfaceAt(input, x, z, top, far);
  if (hit !== null) return hit;
  const floor = floorBelow(input, [x, top, z]);
  return floor !== null && top - floor <= far ? floor : null;
}
