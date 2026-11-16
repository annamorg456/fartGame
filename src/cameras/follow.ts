// Follow constraint (SPEC §25.3): the camera keeps an offset (world or target space) to a target. Smoothing is a
// windowed average of the target position over the previous `smoothing × 1 s`, sampled at 10 Hz: stateless given a
// way to sample the target at past times, so scrubbing and rendering match. A spring would need state (§17).
import type { Vec3 } from '../document/types.ts';
import type { CameraFollow } from './model.ts';

export const FOLLOW_SAMPLE_HZ = 10;
export const MAX_SMOOTHING_S = 3;

export const clampSmoothing = (s: number): number => (Number.isFinite(s) ? Math.min(MAX_SMOOTHING_S, Math.max(0, s)) : 0);

/** Times averaged at scene time `t`: t, t - 0.1, … back to t - smoothing (one sample when smoothing is 0). */
export function followSampleTimes(t: number, smoothing: number): number[] {
  const n = Math.round(clampSmoothing(smoothing) * FOLLOW_SAMPLE_HZ);
  return Array.from({ length: n + 1 }, (_, i) => t - i / FOLLOW_SAMPLE_HZ);
}

/** Mean target position over the window ending at `t`. */
export function windowedAverage(sample: (time: number) => Vec3, t: number, smoothing: number): Vec3 {
  const times = followSampleTimes(t, smoothing);
  const sum: Vec3 = [0, 0, 0];
  for (const time of times) {
    const p = sample(time);
    sum[0] += p[0];
    sum[1] += p[1];
    sum[2] += p[2];
  }
  return [sum[0] / times.length, sum[1] / times.length, sum[2] / times.length];
}

/** The offset in world space: as is ('world'), or turned with the target's yaw ('target', degrees). */
export function offsetInWorld(offset: Vec3, space: CameraFollow['space'], targetYawDeg: number): Vec3 {
  if (space === 'world') return [offset[0], offset[1], offset[2]];
  const a = (targetYawDeg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  // Rotation about +Y (right-handed, as three.js): x' = x cos + z sin, z' = -x sin + z cos.
  return [offset[0] * c + offset[2] * s, offset[1], -offset[0] * s + offset[2] * c];
}

/** Camera position of a follow constraint at time `t`. */
export function followPosition(follow: CameraFollow, t: number, sample: (time: number) => Vec3, targetYawDeg: number): Vec3 {
  const center = windowedAverage(sample, t, follow.smoothing);
  const offset = offsetInWorld(follow.offset, follow.space, targetYawDeg);
  return [center[0] + offset[0], center[1] + offset[1], center[2] + offset[2]];
}

/**
 * Recent target positions on the scene clock. The realtime viewport records the target every frame and samples the
 * window from here (linear between records). When the clock jumps back (scrub, loop), the history restarts.
 */
export class PositionHistory {
  private readonly times: number[] = [];
  private readonly points: Vec3[] = [];

  constructor(private readonly span = MAX_SMOOTHING_S + 0.5) {}

  record(t: number, p: Vec3): void {
    const last = this.times[this.times.length - 1];
    if (last !== undefined && t < last) this.clear();
    if (last !== undefined && t === last) {
      this.points[this.points.length - 1] = [p[0], p[1], p[2]];
      return;
    }
    this.times.push(t);
    this.points.push([p[0], p[1], p[2]]);
    let drop = 0;
    while (drop < this.times.length - 1 && (this.times[drop + 1] ?? t) < t - this.span) drop++;
    if (drop > 0) {
      this.times.splice(0, drop);
      this.points.splice(0, drop);
    }
  }

  clear(): void {
    this.times.length = 0;
    this.points.length = 0;
  }

  get size(): number {
    return this.times.length;
  }

  /** Position at time `t` (clamped to the recorded range), or null when nothing was recorded. */
  sample(t: number): Vec3 | null {
    const n = this.times.length;
    if (n === 0) return null;
    const first = this.times[0] ?? 0;
    const last = this.times[n - 1] ?? 0;
    if (t <= first) return this.points[0] ?? null;
    if (t >= last) return this.points[n - 1] ?? null;
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if ((this.times[mid] ?? 0) <= t) lo = mid;
      else hi = mid;
    }
    const t0 = this.times[lo] ?? 0;
    const t1 = this.times[hi] ?? 0;
    const a = this.points[lo] as Vec3;
    const b = this.points[hi] as Vec3;
    const u = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
    return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
  }
}
