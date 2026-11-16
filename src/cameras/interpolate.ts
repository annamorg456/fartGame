// Camera interpolation (SPEC §25.5, C2). B14 already samples keys with per-key easing and ease amount, positions along
// a centripetal Catmull-Rom (cameras), rotations as slerp with the hemisphere fix and focal length in log space
// (animation/timeline/sample.ts); this file adds what camera moves need on top: splitting a long move into segments
// whose keys keep one smooth speed curve, the 30 Hz trajectory samples, and small quaternion helpers. Pure.
import { Euler, Quaternion, Vector3 } from 'three';
import { sampleTransform } from '../animation/timeline/sample.ts';
import type { Easing, Keyframe, KeyTransform } from '../animation/timeline/model.ts';
import type { Vec3 } from '../document/types.ts';

export { catmullRom, slerpRotation } from '../animation/timeline/sample.ts';

const DEG = Math.PI / 180;
const e = new Euler();

/** Log-space interpolation (focal length feels linear this way). */
export function logLerp(a: number, b: number, u: number): number {
  if (!(a > 0) || !(b > 0)) return a + (b - a) * u;
  return Math.exp(Math.log(a) + (Math.log(b) - Math.log(a)) * u);
}

export const quatOfDeg = (rotationDeg: Vec3, out = new Quaternion()): Quaternion =>
  out.setFromEuler(e.set(rotationDeg[0] * DEG, rotationDeg[1] * DEG, rotationDeg[2] * DEG, 'XYZ'));

/** XYZ Euler degrees of a quaternion (rounded to 1e-4°). */
export function degOfQuat(q: Quaternion): Vec3 {
  e.setFromQuaternion(q, 'XYZ');
  const r = (v: number): number => {
    const x = Math.round((v / DEG) * 1e4) / 1e4;
    return Object.is(x, -0) ? 0 : x;
  };
  return [r(e.x), r(e.y), r(e.z)];
}

/** Angle (degrees) between two orientations, shortest way. */
export function angleBetweenDeg(a: Vec3, b: Vec3): number {
  const qa = quatOfDeg(a);
  const qb = quatOfDeg(b);
  return (2 * Math.acos(Math.min(1, Math.abs(qa.dot(qb))))) / DEG;
}

/** The camera's view direction (unit, world) for an orientation. */
export function forwardOf(q: Quaternion): Vec3 {
  const v = new Vector3(0, 0, -1).applyQuaternion(q);
  return [v.x, v.y, v.z];
}

/** One key of a planned segment chain: its time and the easing of the segment leaving it. */
export interface SegmentKey {
  t: number;
  easing: Easing;
  ease?: number;
}

const easesIn = (easing: Easing): boolean => easing === 'easeIn' || easing === 'easeInOut' || easing === 'smooth';
const easesOut = (easing: Easing): boolean => easing === 'easeOut' || easing === 'easeInOut' || easing === 'smooth';

/**
 * Key times and easings for a move split into `segments` equal steps (equal angle or distance) over [start, start +
 * duration], so the whole move keeps one speed curve: a single segment simply uses the easing; with more, the first
 * segment eases in (cubic), the middle ones are linear and the last eases out, with durations chosen so the speed is
 * continuous where they meet (a cubic ease of amount a leaves at 1 + 2a times the linear speed).
 */
export function segmentKeys(segments: number, start: number, duration: number, easing: Easing, amount = 1): SegmentKey[] {
  const n = Math.max(1, Math.floor(segments));
  const a = Math.min(Math.max(Number.isFinite(amount) ? amount : 1, 0), 1);
  const withEase = (k: SegmentKey): SegmentKey => (a < 1 && k.easing !== 'linear' ? { ...k, ease: a } : k);
  if (n === 1) return [withEase({ t: start, easing }), { t: start + duration, easing: 'linear' }];
  const inn = easesIn(easing);
  const out = easesOut(easing);
  const weights = Array.from({ length: n }, (_, i) => (i === 0 && inn) || (i === n - 1 && out) ? 1 + 2 * a : 1);
  const total = weights.reduce((s, w) => s + w, 0);
  const keys: SegmentKey[] = [];
  let t = start;
  for (let i = 0; i < n; i++) {
    const segEasing: Easing = i === 0 && inn ? 'easeIn' : i === n - 1 && out ? 'easeOut' : 'linear';
    keys.push(withEase({ t, easing: segEasing }));
    t += (duration * weights[i]!) / total;
  }
  keys.push({ t: start + duration, easing: 'linear' });
  return keys;
}

/** Segments needed so no step turns more than `maxStepDeg` (slerp then always takes the intended way round). */
export const segmentsForAngle = (angleDeg: number, maxStepDeg = 60): number => Math.max(1, Math.ceil(Math.abs(angleDeg) / maxStepDeg - 1e-9));

/** Camera positions sampled at `hz` (30 by default) between the first and last transform key: the trajectory dots. */
export function sampleTrajectory(keys: readonly Keyframe<KeyTransform>[] | undefined, hz = 30): Vec3[] {
  if (!keys || keys.length < 2) return keys?.map((k) => [...k.value.position] as Vec3) ?? [];
  const a = keys[0]!.t;
  const b = keys[keys.length - 1]!.t;
  const n = Math.min(4000, Math.max(1, Math.round((b - a) * hz)));
  const out: Vec3[] = [];
  for (let i = 0; i <= n; i++) {
    const sampled = sampleTransform(keys, a + ((b - a) * i) / n, 'catmullRom');
    if (sampled) out.push(sampled.position);
  }
  return out;
}
