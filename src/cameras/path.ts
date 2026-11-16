// Camera paths (SPEC §25.6, C2): a spline through control points the camera travels along by arc length over a
// duration, with easing and an optional look-at target. Pure: no React, no three.js. Each segment is a cubic Bezier;
// a point without a handle gets an automatic tangent (chord-weighted, so the curve passes smoothly through the points
// without loops), a point with a handle uses it (out-handle = `handle`, in-handle = the mirror). Arc length comes from
// a per-path lookup table (cached by points array identity: documents are immutable).
import { ease } from '../animation/timeline/easing.ts';
import type { Easing } from '../animation/timeline/model.ts';
import type { Id, Vec3 } from '../document/types.ts';

export interface CameraPathPoint {
  id: Id;
  position: Vec3;
  /** Optional Bezier handle: offset of the out-handle from the point (the in-handle mirrors it). */
  handle?: Vec3;
}

export interface CameraPath {
  enabled: boolean;
  /** At least 2 points to travel. */
  points: CameraPathPoint[];
  /** Scene seconds the travel starts and lasts. */
  start: number;
  duration: number;
  easing: Easing;
  /** 0–1, default 1: blends linear and the easing curve. */
  ease?: number;
  /** Without a look-at: face along the path ('tangent') or keep the camera's own aim (look-at or rotation keys). */
  aim: 'tangent' | 'camera';
  lookAt?: { targetId: Id; bone?: string };
}

export const PATH_DURATION_RANGE = [0.2, 60] as const;

export function defaultPath(points: CameraPathPoint[], start: number, duration: number): CameraPath {
  return { enabled: true, points, start, duration, easing: 'smooth', aim: 'tangent' };
}

type Segment = [Vec3, Vec3, Vec3, Vec3];

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);

/** The automatic out-tangent offset of point i (a third of the outgoing chord, along the neighbours' direction). */
export function autoHandle(points: readonly CameraPathPoint[], i: number): Vec3 {
  const p = points[i]!.position;
  const prev = points[i - 1]?.position;
  const next = points[i + 1]?.position;
  if (!prev && !next) return [0, 0, 0];
  if (!prev) return scale(sub(next!, p), 1 / 3);
  if (!next) return scale(sub(p, prev), 1 / 3);
  const dir = sub(next, prev);
  const d = len(dir);
  if (d < 1e-9) return [0, 0, 0];
  return scale(dir, len(sub(next, p)) / (3 * d));
}

/** In- and out-handle offsets of point i (auto handles scale the in side by the incoming chord). */
function handlesOf(points: readonly CameraPathPoint[], i: number): { inH: Vec3; outH: Vec3 } {
  const point = points[i]!;
  if (point.handle) return { inH: scale(point.handle, -1), outH: point.handle };
  const outH = autoHandle(points, i);
  const prev = points[i - 1]?.position;
  const next = points[i + 1]?.position;
  if (!prev) return { inH: scale(outH, -1), outH };
  const lin = len(sub(point.position, prev));
  const lout = next ? len(sub(next, point.position)) : lin;
  const o = len(outH);
  const inH = o < 1e-9 ? [0, 0, 0] as Vec3 : scale(outH, -(lout > 1e-9 ? lin / lout : 1));
  return { inH, outH: next ? outH : scale(sub(point.position, prev), 1 / 3) };
}

/** The cubic Bezier segments of a path (n - 1 for n points). */
export function pathSegments(points: readonly CameraPathPoint[]): Segment[] {
  const out: Segment[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!.position;
    const b = points[i + 1]!.position;
    out.push([a, add(a, handlesOf(points, i).outH), add(b, handlesOf(points, i + 1).inH), b]);
  }
  return out;
}

export function bezier([p0, p1, p2, p3]: Segment, u: number): Vec3 {
  const v = 1 - u;
  const a = v * v * v;
  const b = 3 * v * v * u;
  const c = 3 * v * u * u;
  const d = u * u * u;
  return [
    a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
    a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1],
    a * p0[2] + b * p1[2] + c * p2[2] + d * p3[2],
  ];
}

function bezierTangent([p0, p1, p2, p3]: Segment, u: number): Vec3 {
  const v = 1 - u;
  const a = 3 * v * v;
  const b = 6 * v * u;
  const c = 3 * u * u;
  return [
    a * (p1[0] - p0[0]) + b * (p2[0] - p1[0]) + c * (p3[0] - p2[0]),
    a * (p1[1] - p0[1]) + b * (p2[1] - p1[1]) + c * (p3[1] - p2[1]),
    a * (p1[2] - p0[2]) + b * (p2[2] - p1[2]) + c * (p3[2] - p2[2]),
  ];
}

const SAMPLES_PER_SEGMENT = 96;

interface ArcTable {
  segments: Segment[];
  /** Cumulative length at sample k (segment = floor(k / S), u = (k % S) / S); the last entry is the total. */
  lengths: Float64Array;
  total: number;
}

const tables = new WeakMap<readonly CameraPathPoint[], ArcTable>();

function arcTable(points: readonly CameraPathPoint[]): ArcTable {
  const cached = tables.get(points);
  if (cached) return cached;
  const segments = pathSegments(points);
  const n = segments.length * SAMPLES_PER_SEGMENT;
  const lengths = new Float64Array(n + 1);
  let prev = points[0]?.position ?? [0, 0, 0];
  for (let k = 1; k <= n; k++) {
    const s = Math.min(Math.floor((k - 1) / SAMPLES_PER_SEGMENT), segments.length - 1);
    const u = (k - s * SAMPLES_PER_SEGMENT) / SAMPLES_PER_SEGMENT;
    const p = bezier(segments[s]!, u);
    lengths[k] = lengths[k - 1]! + len(sub(p, prev));
    prev = p;
  }
  const table = { segments, lengths, total: lengths[n] ?? 0 };
  tables.set(points, table);
  return table;
}

/** Total arc length of the path (meters). */
export function pathLength(points: readonly CameraPathPoint[]): number {
  return points.length < 2 ? 0 : arcTable(points).total;
}

/** Segment index and Bezier parameter at arc-length fraction `s` (0–1). */
function locate(table: ArcTable, s: number): { segment: number; u: number } {
  const target = Math.min(Math.max(s, 0), 1) * table.total;
  const { lengths } = table;
  let lo = 0;
  let hi = lengths.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (lengths[mid]! <= target) lo = mid;
    else hi = mid;
  }
  const span = lengths[hi]! - lengths[lo]!;
  const k = lo + (span > 1e-12 ? (target - lengths[lo]!) / span : 0);
  const segment = Math.min(Math.floor(k / SAMPLES_PER_SEGMENT), table.segments.length - 1);
  return { segment, u: Math.min(1, k / SAMPLES_PER_SEGMENT - segment) };
}

/** Point at arc-length fraction `s` (0 = first point, 1 = last), so equal steps of `s` are equal distances. */
export function pointAtDistance(points: readonly CameraPathPoint[], s: number): Vec3 {
  if (points.length === 0) return [0, 0, 0];
  if (points.length === 1) return [...points[0]!.position];
  const table = arcTable(points);
  if (table.total < 1e-9) return [...points[0]!.position];
  const { segment, u } = locate(table, s);
  return bezier(table.segments[segment]!, u);
}

/** Unit tangent at arc-length fraction `s` ([0, 0, -1] when undefined). */
export function tangentAtDistance(points: readonly CameraPathPoint[], s: number): Vec3 {
  if (points.length < 2) return [0, 0, -1];
  const table = arcTable(points);
  const { segment, u } = locate(table, s);
  let t = bezierTangent(table.segments[segment]!, u);
  if (len(t) < 1e-9) t = sub(points[points.length - 1]!.position, points[0]!.position);
  const l = len(t);
  return l < 1e-9 ? [0, 0, -1] : scale(t, 1 / l);
}

/** Travel progress (arc-length fraction, eased) at scene time `t`. */
export function pathProgress(path: Pick<CameraPath, 'start' | 'duration' | 'easing' | 'ease'>, t: number): number {
  const d = Math.max(path.duration, 1e-3);
  return ease(path.easing, (t - path.start) / d, path.ease ?? 1);
}

/** True when the path drives the camera (enabled with at least two points). */
export const pathActive = (path: CameraPath | undefined): path is CameraPath => !!path && path.enabled && path.points.length >= 2;

/** Where the camera is on the path at scene time `t`, and the direction of travel there. */
export function pathPoseAt(path: CameraPath, t: number): { position: Vec3; tangent: Vec3 } {
  const s = pathProgress(path, t);
  return { position: pointAtDistance(path.points, s), tangent: tangentAtDistance(path.points, s) };
}

/** Points along the drawn path line (about every `step` meters, at least 2 per segment). */
export function samplePathLine(points: readonly CameraPathPoint[], step = 0.05): Vec3[] {
  if (points.length < 2) return points.map((p) => [...p.position] as Vec3);
  const total = pathLength(points);
  const n = Math.max(2 * (points.length - 1), Math.min(2000, Math.ceil(total / step)));
  const out: Vec3[] = [];
  for (let k = 0; k <= n; k++) out.push(pointAtDistance(points, k / n));
  return out;
}

/** A new point after point `index` (or appended): half-way to the next point, or continuing past the last one. */
export function pointAfter(points: readonly CameraPathPoint[], index: number, id: Id): CameraPathPoint {
  const p = points[index]?.position ?? [0, 1.5, 0];
  const next = points[index + 1]?.position;
  if (next) return { id, position: bezier(pathSegments(points)[index]!, 0.5) };
  const prev = points[index - 1]?.position;
  const dir = prev ? sub(p, prev) : [0, 0, -1] as Vec3;
  const l = len(dir);
  const step = l < 1e-6 ? [0, 0, -1] as Vec3 : scale(dir, 1 / l);
  return { id, position: add(p, scale(step, Math.max(1, Math.min(l, 2)))) };
}
