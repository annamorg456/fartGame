// Inner walls of an enclosure (SPEC §43.1, QR1; BOX1 §37.2): points clamped into the measured box in its own frame
// (the box's axes, which may be turned against the character's), a radius away from each wall and above the inner
// floor. Seat-space points (x = left, y = up, z = forward); the walls are distances from the seat-space origin. Pure.
import type { Vec3, Walls } from './support.ts';

const X: Vec3 = [1, 0, 0];
const Z: Vec3 = [0, 0, 1];

const dotH = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[2] * b[2];
const clamp = (v: number, lo: number, hi: number): number => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));

/** The walls' horizontal frame in seat space (default: the seat axes). */
export function wallFrame(walls: Walls): { x: Vec3; z: Vec3 } {
  return walls.frame ?? { x: X, z: Z };
}

/**
 * A point clamped inside the walls, `radius` from each wall and `floorRadius` (default `radius`) above the inner floor
 * when the walls know it. Above the rim (`walls.top`) nothing holds it in sideways.
 */
export function clampInside(p: Vec3, walls: Walls, radius: number, floorRadius = radius): Vec3 {
  const y = walls.floor === undefined ? p[1] : Math.max(p[1], walls.floor + floorRadius);
  if (walls.top !== undefined && p[1] >= walls.top) return [p[0], y, p[2]];
  const { x, z } = wallFrame(walls);
  const u = dotH(p, x);
  const v = dotH(p, z);
  const du = clamp(u, -walls.right + radius, walls.left - radius) - u;
  const dv = clamp(v, -walls.back + radius, walls.front - radius) - v;
  return [p[0] + du * x[0] + dv * z[0], y, p[2] + du * x[2] + dv * z[2]];
}

/** How far a point is outside the walls (or under the floor; 0 inside). */
export function outsideWalls(p: Vec3, walls: Walls, radius: number, floorRadius = radius): number {
  const q = clampInside(p, walls, radius, floorRadius);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** A point moved `k` (0–1) of the way toward the middle of the walls, horizontally. */
export function towardMiddle(p: Vec3, walls: Walls, k: number): Vec3 {
  const { x, z } = wallFrame(walls);
  const du = ((walls.left - walls.right) / 2 - dotH(p, x)) * k;
  const dv = ((walls.front - walls.back) / 2 - dotH(p, z)) * k;
  return [p[0] + du * x[0] + dv * z[0], p[1], p[2] + du * x[2] + dv * z[2]];
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => scale(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1));

/** The middle joint turns at most this far about the root–end line from the clip's bend (rad): further is a hip or
 * shoulder twisted out of shape. */
export const MAX_BEND_TURN = Math.PI / 3;

/**
 * Where the middle joint of a two-bone limb (knee, elbow) should go to stay inside: of the arc it can take with the
 * root at `a`, the end at `t` and bone lengths `l1`, `l2` (within MAX_BEND_TURN of `prefer`, the clip's own knee),
 * the point inside the walls (`radius` off them; knees and elbows are not held above the floor) nearest to `prefer`,
 * or the least outside one. Null when the limb is straight or the end out of reach (no choice to make).
 */
export function bestBend(a: Vec3, t: Vec3, l1: number, l2: number, walls: Walls, radius: number, prefer: Vec3, steps = 24): Vec3 | null {
  const d = sub(t, a);
  const dist = Math.hypot(d[0], d[1], d[2]);
  if (dist < 1e-6 || dist >= l1 + l2 - 1e-6 || dist <= Math.abs(l1 - l2)) return null;
  const n = scale(d, 1 / dist);
  const along = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const c = add(a, scale(n, along));
  let u = sub(prefer, c);
  u = sub(u, scale(n, dot(u, n)));
  if (Math.hypot(u[0], u[1], u[2]) < 1e-6) u = Math.abs(n[1]) < 0.9 ? cross(n, [0, 1, 0]) : cross(n, [1, 0, 0]);
  u = unit(u);
  const v = cross(n, u);
  let best: Vec3 | null = null;
  let score = Infinity;
  for (let i = -steps; i <= steps; i++) {
    const th = (MAX_BEND_TURN * i) / steps;
    const p = add(c, add(scale(u, h * Math.cos(th)), scale(v, h * Math.sin(th))));
    // Inside first (1 cm out weighs like a radian of turn), then the smallest turn away from the clip's bend.
    const s = outsideWalls(p, walls, radius, Number.NEGATIVE_INFINITY) * 100 + Math.abs(th);
    if (s < score) {
      score = s;
      best = p;
    }
  }
  return best;
}
