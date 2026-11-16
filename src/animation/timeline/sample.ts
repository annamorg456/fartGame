// Pure key sampling (SPEC §11.3, §25.5, §26): the same `t` always gives the same value. The easing of the key a
// segment leaves shapes its progress; positions then interpolate linearly (props, characters) or along a centripetal
// Catmull-Rom through the keys (cameras: no overshoot, no loops); rotations slerp as quaternions with the hemisphere
// fix; scale is linear. Numbers interpolate linearly, in log space (focal length, focus, f-stop) or as steps.
import { Euler, Quaternion } from 'three';
import { ease } from './easing.ts';
import { lerpPacked } from '../../rooms/lighting/lightEntity.ts';
import type { Keyframe, KeyTransform } from './model.ts';

type Vec3 = [number, number, number];

/** 'rgb': packed 0xRRGGBB colors interpolated per channel (light colors, LGT1). */
export type NumberInterp = 'linear' | 'log' | 'step' | 'rgb';
export type PositionInterp = 'linear' | 'catmullRom';

/** The segment around `t`: keys i and i + 1 and the eased progress, or a single key (before the first / after the last). */
export interface Segment<T> {
  i: number;
  a: Keyframe<T>;
  b: Keyframe<T> | null;
  /** Eased progress 0–1 (0 when `b` is null). */
  u: number;
}

/** Keys must be sorted by time (the commands keep them sorted). Returns null for no keys. */
export function segmentAt<T>(keys: readonly Keyframe<T>[] | undefined, t: number): Segment<T> | null {
  if (!keys || keys.length === 0) return null;
  const first = keys[0]!;
  if (t <= first.t || keys.length === 1) return { i: 0, a: first, b: null, u: 0 };
  const lastIndex = keys.length - 1;
  const last = keys[lastIndex]!;
  if (t >= last.t) return { i: lastIndex, a: last, b: null, u: 0 };
  // Binary search for the last key at or before t.
  let lo = 0;
  let hi = lastIndex;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keys[mid]!.t <= t) lo = mid;
    else hi = mid;
  }
  const a = keys[lo]!;
  const b = keys[lo + 1]!;
  const span = b.t - a.t;
  const raw = span > 1e-9 ? (t - a.t) / span : 1;
  return { i: lo, a, b, u: ease(a.easing, raw, a.ease ?? 1) };
}

export function sampleNumber(keys: readonly Keyframe<number>[] | undefined, t: number, interp: NumberInterp = 'linear'): number | undefined {
  const seg = segmentAt(keys, t);
  if (!seg) return undefined;
  if (!seg.b) return seg.a.value;
  const a = seg.a.value;
  const b = seg.b.value;
  if (interp === 'step') return a;
  if (interp === 'rgb') return lerpPacked(a, b, seg.u);
  if (interp === 'log' && a > 0 && b > 0) return Math.exp(Math.log(a) + (Math.log(b) - Math.log(a)) * seg.u);
  return a + (b - a) * seg.u;
}

/** Step keys: the value of the last key at or before `t` (the first key's value before it). */
export function sampleStep<T>(keys: readonly Keyframe<T>[] | undefined, t: number): T | undefined {
  const seg = segmentAt(keys, t);
  return seg ? seg.a.value : undefined;
}

const DEG = Math.PI / 180;
const qa = new Quaternion();
const qb = new Quaternion();
const euler = new Euler();

const lerp3 = (a: Vec3, b: Vec3, u: number): Vec3 => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const mirror = (p: Vec3, about: Vec3): Vec3 => [2 * about[0] - p[0], 2 * about[1] - p[1], 2 * about[2] - p[2]];

/**
 * Centripetal Catmull-Rom (alpha 0.5) between p1 and p2 at progress u, with neighbours p0 and p3 (Barry–Goldman).
 * Coincident points fall back to linear.
 */
export function catmullRom(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, u: number): Vec3 {
  const k = (a: Vec3, b: Vec3): number => Math.max(Math.sqrt(dist(a, b)), 1e-4);
  const t0 = 0;
  const t1 = t0 + k(p0, p1);
  const t2 = t1 + k(p1, p2);
  const t3 = t2 + k(p2, p3);
  if (dist(p1, p2) < 1e-9) return [...p1];
  const t = t1 + (t2 - t1) * u;
  const mix = (a: Vec3, b: Vec3, ta: number, tb: number): Vec3 => lerp3(a, b, (t - ta) / (tb - ta));
  const a1 = mix(p0, p1, t0, t1);
  const a2 = mix(p1, p2, t1, t2);
  const a3 = mix(p2, p3, t2, t3);
  const b1 = mix(a1, a2, t0, t2);
  const b2 = mix(a2, a3, t1, t3);
  return mix(b1, b2, t1, t2);
}

function quatOf(rotationDeg: Vec3, out: Quaternion): Quaternion {
  return out.setFromEuler(euler.set(rotationDeg[0] * DEG, rotationDeg[1] * DEG, rotationDeg[2] * DEG, 'XYZ'));
}

const round = (v: number, f: number): number => {
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
};

/** Slerp of two XYZ Euler rotations (degrees) through quaternions, shortest path. */
export function slerpRotation(a: Vec3, b: Vec3, u: number): Vec3 {
  if (u <= 0) return [...a];
  if (u >= 1) return [...b];
  quatOf(a, qa);
  quatOf(b, qb);
  if (qa.dot(qb) < 0) qb.set(-qb.x, -qb.y, -qb.z, -qb.w); // hemisphere fix
  qa.slerp(qb, u);
  euler.setFromQuaternion(qa, 'XYZ');
  return [round(euler.x / DEG, 1e6), round(euler.y / DEG, 1e6), round(euler.z / DEG, 1e6)];
}

export function sampleTransform(keys: readonly Keyframe<KeyTransform>[] | undefined, t: number, positions: PositionInterp = 'linear'): KeyTransform | undefined {
  const seg = segmentAt(keys, t);
  if (!seg || !keys) return undefined;
  const a = seg.a.value;
  if (!seg.b) return { position: [...a.position], rotationDeg: [...a.rotationDeg], scale: [...a.scale] };
  const b = seg.b.value;
  const u = seg.u;
  let position: Vec3;
  if (positions === 'catmullRom' && keys.length > 2) {
    const prev = keys[seg.i - 1]?.value.position ?? mirror(b.position, a.position);
    const next = keys[seg.i + 2]?.value.position ?? mirror(a.position, b.position);
    position = catmullRom(prev, a.position, b.position, next, u);
  } else {
    position = lerp3(a.position, b.position, u);
  }
  return { position, rotationDeg: slerpRotation(a.rotationDeg, b.rotationDeg, u), scale: lerp3(a.scale, b.scale, u) };
}
