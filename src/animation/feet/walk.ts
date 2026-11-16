// Speed-matched walks (SPEC §43.2, QR2): a walk clip block on a character whose root moves (transform keys) plays
// by the distance walked instead of the clock, so the cycle follows the path speed (eased keys slow it down, a stop
// stops it) and the planted feet stay put: clip time = phase + distance / (clip speed · stride). The stride scale
// fits a whole number of steps into the path, so the walk starts and ends in double support (both feet down: the
// start and stop steps); it stays within ±25 %. ANQ2 measured each captured walk's in-place speed per body; the
// caller scales it with the character's size. Pure.
import { type ClipContacts, doubleSupport } from './contacts.ts';

/** The root of a character at a scene time: world position and yaw (radians about +Y; forward = (sin, cos)). */
export interface RootPose {
  x: number;
  z: number;
  yaw: number;
}
export type RootPathFn = (t: number) => RootPose;

/** Walk speed (m/s) when a walk clip has no measured speed. */
export const FALLBACK_WALK_SPEED = 0.9;
/** Stride scale limits. */
export const STRIDE_MIN = 0.75;
export const STRIDE_MAX = 1.25;
/** Paths shorter than this (m) play by the clock (walking on the spot). */
export const MIN_WALK_DISTANCE = 0.05;
/** Distance table rate (samples per second). */
const TABLE_RATE = 60;

/** Cumulative horizontal distance along a path between two times, sampled at TABLE_RATE. */
export interface DistanceTable {
  t0: number;
  dt: number;
  dist: Float64Array;
}

export function distanceTable(path: RootPathFn, t0: number, t1: number): DistanceTable {
  const n = Math.max(1, Math.ceil((t1 - t0) * TABLE_RATE));
  const dt = (t1 - t0) / n;
  const dist = new Float64Array(n + 1);
  let prev = path(t0);
  for (let i = 1; i <= n; i++) {
    const p = path(t0 + i * dt);
    dist[i] = dist[i - 1]! + Math.hypot(p.x - prev.x, p.z - prev.z);
    prev = p;
  }
  return { t0, dt: Math.max(dt, 1e-9), dist };
}

/** Distance walked at time t (clamped to the table). */
export function distanceAt(table: DistanceTable, t: number): number {
  const n = table.dist.length - 1;
  const x = (t - table.t0) / table.dt;
  if (x <= 0) return 0;
  if (x >= n) return table.dist[n]!;
  const i = Math.floor(x);
  return table.dist[i]! + (table.dist[i + 1]! - table.dist[i]!) * (x - i);
}

/** Total distance of the table. */
export const totalDistance = (table: DistanceTable): number => table.dist[table.dist.length - 1] ?? 0;

/** The first time the table reaches distance d (inverse of distanceAt; plateaus give their start). */
export function timeAtDistance(table: DistanceTable, d: number): number {
  const { dist } = table;
  const n = dist.length - 1;
  if (d <= 0) return table.t0;
  if (d >= dist[n]!) {
    let i = n;
    while (i > 0 && dist[i - 1]! >= dist[n]! - 1e-9) i--;
    return table.t0 + i * table.dt;
  }
  let lo = 0;
  let hi = n;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (dist[mid]! < d) lo = mid;
    else hi = mid;
  }
  const span = dist[hi]! - dist[lo]!;
  return table.t0 + (lo + (span > 1e-12 ? (d - dist[lo]!) / span : 0)) * table.dt;
}

export interface WalkMatch {
  /** Clip seconds at scene time t (wrapped into the clip). */
  clipTime(t: number): number;
  /** Stride scale (1 = the clip's own step length). */
  stride: number;
  /** Clip speed used (m/s, before the stride). */
  speed: number;
  /** Cycle phase at the start (a double-support moment). */
  phase: number;
  /** Distance walked over the block (m). */
  distance: number;
  table: DistanceTable;
}

export interface WalkInput {
  path: RootPathFn;
  /** The block's span on the timeline. */
  start: number;
  end: number;
  /** The clip's in-place speed for this body (m/s). */
  speed: number;
  /** Clip length (one gait cycle or more). */
  duration: number;
  contacts?: ClipContacts | undefined;
  /** Steps per clip loop (2 for one gait cycle). */
  steps?: number;
}

/** Whole steps that fit the path at the clip's own stride, then the stride that makes them fit exactly. */
export function strideFor(distance: number, speed: number, duration: number, steps = 2): { n: number; stride: number } {
  const step = (Math.max(speed, 1e-3) * duration) / Math.max(1, steps);
  const n = Math.max(1, Math.round(distance / step));
  const stride = Math.min(STRIDE_MAX, Math.max(STRIDE_MIN, distance / (n * step)));
  return { n, stride };
}

/** The speed-matched clip time of a walk block, or null when the root hardly moves (the clock plays it). */
export function matchWalk(input: WalkInput): WalkMatch | null {
  const { path, start, end, duration } = input;
  if (!(end > start) || !(duration > 0)) return null;
  const table = distanceTable(path, start, end);
  const distance = totalDistance(table);
  if (distance < MIN_WALK_DISTANCE) return null;
  const speed = input.speed > 0 ? input.speed : FALLBACK_WALK_SPEED;
  const { stride } = strideFor(distance, speed, duration, input.steps ?? 2);
  const phase = doubleSupport(input.contacts, duration, true)[0] ?? 0;
  const k = speed * stride;
  return {
    stride, speed, phase, distance, table,
    clipTime: (t) => {
      const c = phase + distanceAt(table, t) / k;
      return ((c % duration) + duration) % duration;
    },
  };
}

/** True for a clip that walks in place (it has a measured walk speed, or its id says so). */
export function isWalkClip(clipId: string, info: { speed?: { female?: number; male?: number } | undefined } | null | undefined): boolean {
  return !!info?.speed || /(^|[._])walk/.test(clipId);
}

/** The clip's in-place speed for a body (m/s): the measured one per sex, scaled by the body's size. */
export function walkSpeed(info: { speed?: { female?: number; male?: number } | undefined } | null | undefined, sex: 'female' | 'male', sizeScale: number): number {
  const base = info?.speed?.[sex] ?? info?.speed?.female ?? info?.speed?.male ?? FALLBACK_WALK_SPEED;
  return base * Math.max(0.3, sizeScale);
}
