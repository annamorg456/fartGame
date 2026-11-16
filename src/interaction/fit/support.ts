// Support measurement (SPEC §43.1, QR1): what an attached character sits or lies on, measured in seat space with a
// few rays against the target's meshes (ATT2's CastRay, three-mesh-bvh in the app) plus the room floor plane: the
// seat height above whatever is under the feet (a rung or footrest counts), the seat depth, the backrest (distance and
// recline), armrests, the inner walls of an enclosure (inside boxes, along the box's own axes) and, for lying, the
// room along the body with the rise at each end (supportLying.ts). Character targets are measured from the base's
// posed proxy capsules instead (bodySupport, legsFront). Distances scale with the character (s = standing height /
// 1.7). Pure (no three.js scene access).
import {
  add, dirToSeat, dirToWorld, dot, FAR_FLOOR, firstFacing, floorBelow, horizontalUnit, type MeasureInput, mul, scaleOf,
  sub, surfaceAt, toSeat, toWorld, type Vec3,
} from './supportRays.ts';

export {
  dirToSeat, dirToWorld, dot, FAR_FLOOR, type MeasureInput, type SeatSpace, toSeat, toWorld, type Vec3,
} from './supportRays.ts';
export { type LyingEnd, type LyingSupport, measureLying } from './supportLying.ts';

export interface Backrest {
  /** Distance behind the origin at `y` (m, positive = behind). */
  distance: number;
  /** Height of that sample above the origin (m). */
  y: number;
  /** Recline from vertical (degrees; positive = the top is further back). */
  angleDeg: number;
}

export interface Armrest {
  side: 'l' | 'r';
  /** Top point in seat space (x = its lateral middle, y = top height, z = in front of the hips). */
  top: Vec3;
}

/**
 * Inner walls around the origin (inside boxes): distances along +x (left), -x (right), +z (front) and -z (back) of
 * `frame` (seat-space horizontal unit vectors; absent = the seat axes), and the inner floor height.
 */
export interface Walls {
  left: number;
  right: number;
  front: number;
  back: number;
  frame?: { x: Vec3; z: Vec3 };
  /** Inner floor (seat space y): hands and feet stay above it. */
  floor?: number;
  /** The rim (seat space y): a knee or hand above it may stick out over the edge. */
  top?: number;
}

export interface Support {
  /** Seat surface height at the origin (seat space, ≈ 0). */
  seatY: number;
  /** The floor under the feet (seat space y, negative), null when nothing is within 3 m. */
  floorY: number | null;
  /** A rung or footrest between the seat and the floor under the feet (seat space y), else null. */
  footRestY: number | null;
  /** Forward distance from the origin to the seat's front edge (m), up to MAX_DEPTH × s. */
  depth: number;
  backrest: Backrest | null;
  armrests: Armrest[];
  /** Inner walls around the origin (inside boxes), else null. */
  walls: Walls | null;
}

export const MAX_DEPTH = 0.8;
/** Backrest probe heights above the seat (× scale): the lower back, mid back and upper back. */
const BACK_PROBES = [0.2, 0.325, 0.45] as const;

/** Forward distance from the origin to the seat's front edge: walk forward while the surface stays at seat height. */
export function seatDepth(input: MeasureInput, seatY: number): number {
  const s = scaleOf(input.height);
  for (let z = 0.05 * s; z <= MAX_DEPTH * s + 1e-9; z += 0.05 * s) {
    const y = surfaceAt(input, 0, z, seatY + 0.3 * s, 0.4 * s);
    if (y === null || y < seatY - 0.06 * s) return Math.max(0, z - 0.025 * s);
  }
  return MAX_DEPTH * s;
}

/** The seat surface height at the origin (seat space y; 0 when nothing is hit). */
export function seatSurface(input: MeasureInput): number {
  const s = scaleOf(input.height);
  return surfaceAt(input, 0, 0, 0.3 * s, 0.6 * s) ?? 0;
}

/**
 * Backrest: horizontal rays backward at the lower, mid and upper back. The lowest hit gives the distance, the lowest
 * and highest hits the recline (a couch back lower than the upper probe still shows its recline from the mid one).
 */
function measureBackrest(input: MeasureInput, seatY: number, s: number): Backrest | null {
  const hits: Array<{ y: number; d: number }> = [];
  for (const k of BACK_PROBES) {
    const y = seatY + k * s;
    const hit = firstFacing(input, [0, y, 0.1 * s], [0, 0, -1], 0.8 * s, [0, 0, 1], 0.3);
    if (hit) hits.push({ y, d: -hit.seat[2] });
  }
  const lo = hits[0];
  const hi = hits[hits.length - 1];
  if (!lo || !hi) return null;
  const angleDeg = hi === lo ? 0 : (Math.atan2(hi.d - lo.d, hi.y - lo.y) * 180) / Math.PI;
  return { distance: lo.d, y: lo.y, angleDeg };
}

/** Inner walls at seatY + 0.25 s, along the target's own axes when given (else the seat axes); null when open. */
function measureWalls(input: MeasureInput, seatY: number, s: number): Walls | null {
  const axisOf = (w: Vec3 | undefined, fallback: Vec3): Vec3 => (w ? horizontalUnit(dirToSeat(input.space, w)) : null) ?? fallback;
  const x = axisOf(input.wallAxes?.[0], [1, 0, 0]);
  let z = axisOf(input.wallAxes?.[1], [0, 0, 1]);
  if (Math.abs(dot(x, z)) > 0.5) z = [-x[2], 0, x[0]];
  const at = (dir: Vec3): number | null => {
    const hits = input.cast(toWorld(input.space, [0, seatY + 0.25 * s, 0]), dirToWorld(input.space, dir), 1.2 * s);
    return hits[0]?.distance ?? null;
  };
  const l = at(x);
  const r = at(mul(x, -1));
  const f = at(z);
  const b = at(mul(z, -1));
  if (l === null && r === null && f === null && b === null) return null;
  const open = 1.2 * s;
  const framed = input.wallAxes ? { frame: { x, z } } : {};
  const o = input.space.origin;
  const top = input.wallTop === undefined ? {} : { top: toSeat(input.space, [o[0], input.wallTop, o[2]])[1] };
  return { left: l ?? open, right: r ?? open, front: f ?? open, back: b ?? open, ...framed, floor: seatY, ...top };
}

/** Measures the support of a seated (or crouching) character. */
export function measureSupport(input: MeasureInput): Support {
  const s = scaleOf(input.height);
  const seatY = seatSurface(input);
  const depth = seatDepth(input, seatY);

  // Under the feet: just past the front edge, the highest surface below the seat (rung, footrest), and the floor.
  const footZ = Math.min(depth, MAX_DEPTH * s) + 0.1 * s;
  let floorY = floorBelow(input, [0, seatY, footZ]);
  let footRestY: number | null = null;
  let lowest: number | null = null;
  for (const x of [0, 0.1 * s, -0.1 * s]) {
    const hits = input.cast(toWorld(input.space, [x, seatY - 0.04 * s, footZ]), dirToWorld(input.space, [0, -1, 0]), FAR_FLOOR);
    let first = true;
    for (const hit of hits) {
      const y = toSeat(input.space, hit.point)[1];
      if (y > seatY - 0.12 * s || Math.abs(dot(hit.normal, input.space.up)) < 0.5) continue;
      if (lowest === null || y < lowest) lowest = y;
      if (!first) continue;
      first = false;
      if (floorY !== null && y <= floorY + 0.05 * s) continue;
      if (footRestY === null || y > footRestY) footRestY = y;
    }
  }
  // No room floor: the lowest upward hit under the feet stands in for it.
  if (floorY === null) floorY = lowest;
  if (footRestY !== null && floorY !== null && footRestY <= floorY + 0.05 * s) footRestY = null;

  const backrest = measureBackrest(input, seatY, s);

  // Armrests: a surface 8–45 cm above the seat beside the hips.
  const armrests: Armrest[] = [];
  for (const side of ['l', 'r'] as const) {
    const sign = side === 'l' ? 1 : -1;
    for (const x of [0.22, 0.28, 0.34, 0.4]) {
      const y = surfaceAt(input, sign * x * s, 0.1 * s, seatY + 0.6 * s, 0.6 * s);
      if (y === null) continue;
      const rise = y - seatY;
      if (rise < 0.08 * s || rise > 0.45 * s) continue;
      armrests.push({ side, top: [sign * x * s, y, 0.15 * s] });
      break;
    }
  }

  const walls = input.inside ? measureWalls(input, seatY, s) : null;
  return { seatY, floorY, footRestY, depth, backrest, armrests, walls };
}

/** A posed capsule of the base character, in seat space (`id` from the proxy: pelvis, thigh_l, forearm_r…). */
export interface SeatCapsule {
  a: Vec3;
  b: Vec3;
  r: number;
  id?: string;
}

export interface BodySupport {
  /** Half-width of the base's body just under the seat (m): the legs straddle it or go to one side. */
  halfWidth: number;
}

/** Arms are not body width: a base's hands resting on its thighs made riders straddle 45° wide. */
const ARM_CAPSULE = /^(upperarm|forearm|lowerarm|hand)_/;

const samples = (c: SeatCapsule): Vec3[] => [0, 1, 2, 3, 4].map((k) => add(c.a, mul(sub(c.b, c.a), k / 4)));

/** Character targets: the base's half-width under the seat from its posed proxy capsules (S1 anchors), arms excluded. */
export function bodySupport(capsules: readonly SeatCapsule[], height: number): BodySupport {
  const s = scaleOf(height);
  let half = 0;
  for (const c of capsules) {
    if (c.id && ARM_CAPSULE.test(c.id)) continue;
    for (const p of samples(c)) {
      if (p[1] > 0.05 * s || p[1] < -0.3 * s) continue;
      if (p[2] < -0.25 * s || p[2] > 0.35 * s) continue;
      half = Math.max(half, Math.abs(p[0]) + c.r);
    }
  }
  return { halfWidth: half };
}

/**
 * Follow-up #64: the base's half-width where a kneeling rider's thighs and knees go down beside it: her seat point is
 * on the surface she kneels on, so the base is above it, from there up to her hips (`hipY`, seat space), within
 * `reach` ahead of and behind her hips; arms count (they lie beside his chest, where her knees go).
 */
export function kneelSupport(capsules: readonly SeatCapsule[], hipY: number, hipZ: number, reach: number): BodySupport {
  let half = 0;
  for (const c of capsules) {
    for (const p of samples(c)) {
      if (p[1] < -0.02 || p[1] > hipY) continue;
      if (Math.abs(p[2] - hipZ) > reach) continue;
      half = Math.max(half, Math.abs(p[0]) + c.r);
    }
  }
  return { halfWidth: half };
}

/**
 * The front of the base's legs below the seat (seat-space z of the foremost thigh or shin surface within `halfX` of
 * the middle; -Infinity when none): a lap rider's shins hang in front of the base's knees.
 */
export function legsFront(capsules: readonly SeatCapsule[], halfX: number, height: number): number {
  const s = scaleOf(height);
  let front = -Infinity;
  for (const c of capsules) {
    if (!c.id || !/^(thigh|shin)_/.test(c.id)) continue;
    for (const p of samples(c)) {
      if (p[1] > 0.05 * s || p[1] < -0.6 * s || Math.abs(p[0]) - c.r > halfX) continue;
      front = Math.max(front, p[2] + c.r);
    }
  }
  return front;
}

/** The closest point on a capsule's surface to `p` (seat space), and its outward normal. */
export function closestOnCapsule(c: SeatCapsule, p: Vec3): { point: Vec3; normal: Vec3; distance: number } {
  const ab = sub(c.b, c.a);
  const l2 = dot(ab, ab);
  const t = l2 > 1e-12 ? Math.min(1, Math.max(0, dot(sub(p, c.a), ab) / l2)) : 0;
  const axis = add(c.a, mul(ab, t));
  const d = sub(p, axis);
  const len = Math.hypot(d[0], d[1], d[2]);
  const n: Vec3 = len > 1e-9 ? mul(d, 1 / len) : [0, 1, 0];
  return { point: add(axis, mul(n, c.r)), normal: n, distance: len - c.r };
}
