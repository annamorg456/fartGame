// The gas mask's hose (SPEC §23.8, P7): a flexible tube from the mask's front port to its free end that sags under
// gravity, bends smoothly into both connectors and keeps its length. Deterministic: a pure function of the two ends
// (and what it rests on), so scrubbing and rendering draw the same hose.
// - The shape is a cubic Bézier between the ends (leaving each connector along its axis) plus a parabolic sag; the sag
//   is solved by bisection so the polyline is as long as the hose. Lying on the floor, it spreads sideways instead.
// - Past its length the hose is taut (a straight line: the end pulls it).
// - It rests on bodies (CLIP1 proxy capsules) and furniture (a support height under each point): a light push out,
//   then a few rounds of length-keeping relaxation with the ends pinned. Follow-up #32: furniture is also solid
//   (`solids`: out of any mesh it enters, sides and backrests too), so the hose no longer passes through a couch.
import { type PushCapsule, pushOutOfCapsule } from '../../contacts/hairPush.ts';
import type { Vec3 } from './model.ts';

export interface HoseInput {
  /** The mask's port (world). */
  start: Vec3;
  /** Unit direction the hose leaves the port. */
  startDir: Vec3;
  /** The free end's opening (world). */
  end: Vec3;
  /** Unit direction the hose leaves the end connector (into the hose). */
  endDir: Vec3;
  /** Rest length (m). */
  length: number;
  /** Tube radius (m): the clearance kept from bodies and surfaces. */
  radius: number;
  /** Floor height (default 0). */
  floorY?: number;
  /** Body capsules to rest on (world). */
  obstacles?: readonly PushCapsule[];
  /** Height of the highest surface below (x, z) under height y (furniture tops), or the floor. */
  support?: (x: number, z: number, y: number) => number;
  /** Follow-up #32: moves a point (world) out of solid furniture, keeping `radius` from its surface. */
  solids?: (p: Vec3, radius: number) => Vec3;
  /** Polyline points (default 33). */
  points?: number;
}

export interface HoseCurve {
  points: Vec3[];
  /** The ends are as far apart as the hose is long (it is pulled straight). */
  taut: boolean;
}

/** Relaxation rounds after the push (fixed: the result is deterministic). */
export const RELAX_ROUNDS = 8;
const BISECT = 26;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Length of a polyline. */
export function polylineLength(points: readonly Vec3[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += dist(points[i - 1] as Vec3, points[i] as Vec3);
  return total;
}

function unit(v: Vec3, fallback: Vec3): Vec3 {
  const l = len(v);
  return l > 1e-8 ? [v[0] / l, v[1] / l, v[2] / l] : fallback;
}

/** Horizontal unit perpendicular to the chord (the side the hose spreads to on the floor). */
function sideOf(chord: Vec3): Vec3 {
  const h = Math.hypot(chord[0], chord[2]);
  return h > 1e-6 ? [-chord[2] / h, 0, chord[0] / h] : [1, 0, 0];
}

interface Shape {
  p0: Vec3;
  c0: Vec3;
  c1: Vec3;
  p1: Vec3;
  side: Vec3;
  floor: number;
  n: number;
}

function shapePoints(s: Shape, sag: number, spread: number): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < s.n; i++) {
    const u = i / (s.n - 1);
    const a = (1 - u) ** 3;
    const b = 3 * u * (1 - u) ** 2;
    const c = 3 * u * u * (1 - u);
    const d = u ** 3;
    const bell = 4 * u * (1 - u);
    const lateral = spread * Math.sin(Math.PI * u);
    const p: Vec3 = [
      a * s.p0[0] + b * s.c0[0] + c * s.c1[0] + d * s.p1[0] + s.side[0] * lateral,
      a * s.p0[1] + b * s.c0[1] + c * s.c1[1] + d * s.p1[1] - sag * bell,
      a * s.p0[2] + b * s.c0[2] + c * s.c1[2] + d * s.p1[2] + s.side[2] * lateral,
    ];
    if (i > 0 && i < s.n - 1) p[1] = Math.max(p[1], s.floor);
    out.push(p);
  }
  return out;
}

/** Bisection on a monotonic length function: the parameter in [0, hi] whose length is `target`. */
function solve(f: (x: number) => number, target: number, hi: number): number {
  let lo = 0;
  let top = hi;
  for (let i = 0; i < BISECT; i++) {
    const mid = (lo + top) / 2;
    if (f(mid) < target) lo = mid;
    else top = mid;
  }
  return (lo + top) / 2;
}

function straight(a: Vec3, b: Vec3, n: number): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    out.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u]);
  }
  return out;
}

/** Pushes the inner points out of the capsules and above the supports (heights measured once per point). */
function push(points: Vec3[], input: HoseInput, heights: readonly number[]): void {
  const r = input.radius;
  for (let i = 1; i < points.length - 1; i++) {
    let p = points[i] as Vec3;
    for (const c of input.obstacles ?? []) p = pushOutOfCapsule(p, c, r);
    if (input.solids) p = input.solids(p, r);
    const floor = (heights[i] ?? input.floorY ?? 0) + r;
    if (p[1] < floor) p = [p[0], floor, p[2]];
    points[i] = p;
  }
}

/** Keeps every segment at the rest length (ends pinned): one Jacobi-free sweep forward and back. */
function relax(points: Vec3[], rest: number): void {
  const n = points.length;
  const fix = (i: number, j: number, wi: number, wj: number): void => {
    const a = points[i] as Vec3;
    const b = points[j] as Vec3;
    const d = sub(b, a);
    const l = len(d);
    if (l < 1e-9) return;
    const k = (l - rest) / l;
    const w = wi + wj;
    if (w <= 0) return;
    points[i] = [a[0] + d[0] * k * (wi / w), a[1] + d[1] * k * (wi / w), a[2] + d[2] * k * (wi / w)];
    points[j] = [b[0] - d[0] * k * (wj / w), b[1] - d[1] * k * (wj / w), b[2] - d[2] * k * (wj / w)];
  };
  for (let i = 0; i + 1 < n; i++) fix(i, i + 1, i === 0 ? 0 : 1, i + 1 === n - 1 ? 0 : 1);
  for (let i = n - 2; i >= 0; i--) fix(i, i + 1, i === 0 ? 0 : 1, i + 1 === n - 1 ? 0 : 1);
}

/** The hose polyline from the port to the free end. */
export function hoseCurve(input: HoseInput): HoseCurve {
  const n = Math.max(5, Math.floor(input.points ?? 33));
  const length = Math.max(0.05, input.length);
  const chord = sub(input.end, input.start);
  const c = len(chord);
  if (c >= length * 0.995) return { points: straight(input.start, input.end, n), taut: true };
  const d0 = unit(input.startDir, [0, 0, 1]);
  const d1 = unit(input.endDir, [0, 0, -1]);
  // Connector lead-in: the hose leaves each end along its axis, shorter when the ends are close.
  const k = Math.min(0.12, length * 0.12, Math.max(0.02, (length - c) * 0.5 + c * 0.25));
  const floor = (input.floorY ?? 0) + input.radius;
  const shape: Shape = {
    p0: input.start, p1: input.end, n, floor, side: sideOf(chord),
    c0: [input.start[0] + d0[0] * k, input.start[1] + d0[1] * k, input.start[2] + d0[2] * k],
    c1: [input.end[0] + d1[0] * k, input.end[1] + d1[1] * k, input.end[2] + d1[2] * k],
  };
  const maxSag = length;
  let sag = solve((x) => polylineLength(shapePoints(shape, x, 0)), length, maxSag);
  let spread = 0;
  if (polylineLength(shapePoints(shape, maxSag, 0)) < length * 0.995) {
    // Lying on the floor: as much sag as fits, then spread sideways.
    sag = maxSag;
    spread = solve((x) => polylineLength(shapePoints(shape, sag, x)), length, length);
  }
  const points = shapePoints(shape, sag, spread);
  if (!input.obstacles?.length && !input.support && !input.solids) return { points, taut: false };
  const heights = points.map((p, i) => (i === 0 || i === n - 1 || !input.support ? input.floorY ?? 0 : input.support(p[0], p[2], p[1] + 0.02)));
  const rest = length / (n - 1);
  push(points, input, heights);
  for (let round = 0; round < RELAX_ROUNDS; round++) {
    relax(points, rest);
    push(points, input, heights);
  }
  return { points, taut: false };
}

/** Point at arc fraction u (0 = port, 1 = free end) along a polyline. */
export function pointAlong(points: readonly Vec3[], u: number): Vec3 {
  const total = polylineLength(points);
  let target = Math.min(1, Math.max(0, u)) * total;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Vec3;
    const b = points[i] as Vec3;
    const l = dist(a, b);
    if (target <= l || i === points.length - 1) {
      const f = l > 1e-9 ? Math.min(1, target / l) : 0;
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
    }
    target -= l;
  }
  return [...(points[0] as Vec3)];
}
