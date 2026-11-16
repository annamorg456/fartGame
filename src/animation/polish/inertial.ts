// QR3 (SPEC §43.3): inertial blending (inertialization, Bollo 2016) instead of linear crossfades. At a blend boundary
// the incoming pose takes over at once and the difference to the outgoing pose (per bone: an axis and an angle, plus
// the pelvis position) decays to zero over the blend length along a quintic that starts with the difference's own
// velocity and ends with zero velocity and acceleration: no mushy middle pose, no pop. Pure math plus the boundary
// list of a layer's blocks; the runtime samples the poses on both sides of each boundary (cached per boundary).
import { stepInstant } from '../timeline/crossfade.ts';
import type { ClipBlock } from '../timeline/model.ts';

/** Per-block blend mode: 'auto' (absent) follows the character's setting. */
export type BlendMode = NonNullable<ClipBlock['blendMode']>;
export const BLEND_MODES: readonly BlendMode[] = ['auto', 'inertial', 'linear'];
export const BLEND_MODE_LABELS: Readonly<Record<BlendMode, string>> = { auto: 'Auto', inertial: 'Inertial', linear: 'Linear' };

export function isBlendMode(v: unknown): v is BlendMode {
  return typeof v === 'string' && (BLEND_MODES as readonly string[]).includes(v);
}

/** True when the block blends inertially (its own mode, else the character's default). Derived falls stay linear. */
export function blendsInertially(block: Pick<ClipBlock, 'id' | 'blendMode'>, characterDefault: boolean): boolean {
  if (block.blendMode === 'inertial') return true;
  if (block.blendMode === 'linear') return false;
  if (block.id.startsWith('fall:')) return false;
  return characterDefault;
}

/**
 * The decaying difference x(t) for 0 ≤ t (seconds since the boundary): x(0) = x0, x'(0) = v0, zero (with zero
 * velocity and acceleration) from T on. A velocity pointing away from zero is dropped; a fast approach shortens T so
 * the curve never overshoots.
 */
export function inertialize(x0: number, v0: number, T: number, t: number): number {
  if (!(T > 1e-4) || t >= T || x0 === 0) return t >= T ? 0 : x0;
  if (t <= 0) return x0;
  // Work with a positive difference.
  const sign = x0 < 0 ? -1 : 1;
  const x = x0 * sign;
  let v = v0 * sign;
  if (v > 0) v = 0;
  let span = T;
  if (v < 0) span = Math.min(span, (-5 * x) / v);
  if (t >= span) return 0;
  const T2 = span * span;
  const a0 = (-8 * v * span - 20 * x) / T2;
  const A = -(a0 * T2 + 6 * v * span + 12 * x) / (2 * T2 * T2 * span);
  const B = (3 * a0 * T2 + 16 * v * span + 30 * x) / (2 * T2 * T2);
  const C = -(3 * a0 * T2 + 12 * v * span + 20 * x) / (2 * T2 * span);
  const value = ((((A * t + B) * t + C) * t + a0 / 2) * t + v) * t + x;
  return value * sign;
}

type Quat = [number, number, number, number];
type Vec3 = [number, number, number];

/** Rotation vector (axis × angle, radians) of a unit quaternion [x, y, z, w] (shortest arc). */
export function rotationVector(q: Readonly<Quat>): Vec3 {
  let [x, y, z, w] = q;
  if (w < 0) {
    x = -x; y = -y; z = -z; w = -w;
  }
  const s = Math.hypot(x, y, z);
  if (s < 1e-9) return [0, 0, 0];
  const angle = 2 * Math.atan2(s, w);
  return [(x / s) * angle, (y / s) * angle, (z / s) * angle];
}

/** a · b⁻¹ for unit quaternions (the rotation that takes b to a, applied on the left). */
export function quatDiff(a: Readonly<Quat>, b: Readonly<Quat>): Quat {
  const [ax, ay, az, aw] = a;
  const bx = -b[0];
  const by = -b[1];
  const bz = -b[2];
  const bw = b[3];
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

/** Quaternion [x, y, z, w] of a rotation about a unit axis by `angle` radians. */
export function axisAngle(axis: Readonly<Vec3>, angle: number): Quat {
  const h = angle / 2;
  const s = Math.sin(h);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(h)];
}

/** One decaying difference: a unit axis, the starting amount (radians or metres) and its velocity along the axis. */
export interface Decay {
  axis: Vec3;
  x0: number;
  v0: number;
}

const dot = (a: Readonly<Vec3>, b: Readonly<Vec3>): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** A decay from a difference vector now and `h` seconds earlier (rotation vectors or position differences). */
export function decayOf(now: Readonly<Vec3>, before: Readonly<Vec3>, h: number): Decay | null {
  const x0 = Math.hypot(now[0], now[1], now[2]);
  if (x0 < 1e-5) return null;
  const axis: Vec3 = [now[0] / x0, now[1] / x0, now[2] / x0];
  const v0 = h > 0 ? (x0 - dot(before, axis)) / h : 0;
  return { axis, x0, v0 };
}

/** A blend boundary: the time the incoming pose takes over and the blend length the difference decays over. */
export interface Boundary {
  t: number;
  length: number;
}

/** Envelope spans as crossfade.ts computes them (start/end are effective, fades in seconds). */
export interface BoundarySpan {
  block: Pick<ClipBlock, 'id'>;
  start: number;
  end: number;
  fadeIn: number;
  fadeOut: number;
  /** Which sides blend inertially. */
  inertialIn: boolean;
  inertialOut: boolean;
}

/**
 * Boundaries of a layer's spans (same times merged, the longer blend kept), sorted. Follow-up #44: at the instants the
 * envelope steps at (timeline/crossfade.ts stepInstant), so a decay never runs on the still-outgoing pose.
 */
export function boundaries(spans: readonly BoundarySpan[]): Boundary[] {
  const out: Boundary[] = [];
  const push = (t: number, length: number): void => {
    if (!(length > 1e-3)) return;
    const hit = out.find((b) => Math.abs(b.t - t) < 1e-4);
    if (hit) hit.length = Math.max(hit.length, length);
    else out.push({ t, length });
  };
  for (const s of spans) {
    if (s.inertialIn && s.fadeIn > 0) push(stepInstant(s.start), s.fadeIn);
    if (s.inertialOut && s.fadeOut > 0) push(stepInstant(s.end - s.fadeOut), s.fadeOut);
  }
  return out.sort((a, b) => a.t - b.t);
}

/** The boundaries whose decay is running at `t`. */
export const activeBoundaries = (list: readonly Boundary[], t: number): Boundary[] =>
  list.filter((b) => t >= b.t && t < b.t + b.length);
