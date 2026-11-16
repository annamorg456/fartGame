// Penetration depth and normal for each shape pair of the contact scan (SPEC §41, CLIP1): proxy capsules and spheres
// (a sphere is a capsule with a = b) against other proxies and against planes (floor, walls). The normal is the
// direction that pushes the first shape out of the second; `along` is where on the first shape's axis the contact is
// (0 = a, 1 = b). Meshes are in meshContact.ts (three-mesh-bvh). Pure: no three.js.
import type { Vec3 } from './proxies.ts';

export interface Segment {
  a: Vec3;
  b: Vec3;
  radius: number;
}

export interface Penetration {
  /** How far the shapes overlap (m, > 0 when they do). */
  depth: number;
  /** Unit direction that moves the first shape out of the second. */
  normal: Vec3;
  /** The contact point on the first shape's surface (world). */
  point: Vec3;
  /** Position of the contact along the first shape's axis (0–1). */
  along: number;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/** Parameters (s on [a0, a1], t on [b0, b1]) of the closest points between two segments. */
export function closestSegmentParams(a0: Vec3, a1: Vec3, b0: Vec3, b1: Vec3): [number, number] {
  const d1 = sub(a1, a0);
  const d2 = sub(b1, b0);
  const r = sub(a0, b0);
  const a = dot(d1, d1);
  const e = dot(d2, d2);
  const f = dot(d2, r);
  if (a <= 1e-12 && e <= 1e-12) return [0, 0];
  if (a <= 1e-12) return [0, clamp01(f / e)];
  const c = dot(d1, r);
  if (e <= 1e-12) return [clamp01(-c / a), 0];
  const b = dot(d1, d2);
  const denom = a * e - b * b;
  let s = denom > 1e-12 ? clamp01((b * f - c * e) / denom) : 0;
  let t = (b * s + f) / e;
  if (t < 0) {
    t = 0;
    s = clamp01(-c / a);
  } else if (t > 1) {
    t = 1;
    s = clamp01((b - c) / a);
  }
  return [s, t];
}

/** A stable fallback normal when two axes cross exactly: perpendicular to the first axis, preferring up. */
function fallbackNormal(axis: Vec3): Vec3 {
  const up: Vec3 = [0, 1, 0];
  const l2 = dot(axis, axis);
  if (l2 < 1e-12) return up;
  const k = dot(up, axis) / l2;
  const n = sub(up, [axis[0] * k, axis[1] * k, axis[2] * k]);
  const l = Math.hypot(n[0], n[1], n[2]);
  return l > 1e-6 ? [n[0] / l, n[1] / l, n[2] / l] : [1, 0, 0];
}

/** Capsule (or sphere) against capsule (or sphere). Null when they do not overlap. */
export function segmentVsSegment(p: Segment, q: Segment): Penetration | null {
  const [s, t] = closestSegmentParams(p.a, p.b, q.a, q.b);
  const cp = lerp(p.a, p.b, s);
  const cq = lerp(q.a, q.b, t);
  const d = sub(cp, cq);
  const dist = Math.hypot(d[0], d[1], d[2]);
  const depth = p.radius + q.radius - dist;
  if (depth <= 0) return null;
  const normal: Vec3 = dist > 1e-6 ? [d[0] / dist, d[1] / dist, d[2] / dist] : fallbackNormal(sub(p.b, p.a));
  const point: Vec3 = [cp[0] - normal[0] * p.radius, cp[1] - normal[1] * p.radius, cp[2] - normal[2] * p.radius];
  return { depth, normal, point, along: s };
}

/** Capsule against a plane (unit normal pointing out of the obstacle). `extent` limits the plane around its point. */
export function segmentVsPlane(p: Segment, point: Vec3, normal: Vec3, extent = Infinity): Penetration | null {
  const da = dot(sub(p.a, point), normal);
  const db = dot(sub(p.b, point), normal);
  const along = Math.abs(da - db) < 1e-6 ? 0.5 : da < db ? 0 : 1;
  const low = Math.min(da, db);
  const depth = p.radius - low;
  if (depth <= 0) return null;
  const c = lerp(p.a, p.b, along);
  if (Number.isFinite(extent)) {
    const rel = sub(c, point);
    const h = dot(rel, normal);
    const lateral = Math.hypot(rel[0] - normal[0] * h, rel[1] - normal[1] * h, rel[2] - normal[2] * h);
    if (lateral > extent + p.radius) return null;
  }
  return { depth, normal: [...normal], point: [c[0] - normal[0] * p.radius, c[1] - normal[1] * p.radius, c[2] - normal[2] * p.radius], along };
}

/** The axis point of a segment at `along`. */
export const axisPoint = (p: Pick<Segment, 'a' | 'b'>, along: number): Vec3 => lerp(p.a, p.b, along);
