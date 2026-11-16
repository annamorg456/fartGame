// Dynamic garment wrinkles (QR9, SPEC §43.9): sleeves, trousers and tops fold at bent elbows, knees, hips and the
// waist. The wrinkle layer is two parts, kept separate so CLOTH3 can put static drape folds under it and tune both per
// fabric (follow-up #29):
// - per garment (static, from the rest geometry and the body's rest joints): each vertex's zone (the joint it folds
//   around), its weight there (inside the fold, more on the flexion side), its coordinate along the limb from the joint
//   (the ridges run around the limb) and its angle around the limb (the ridges wander a little);
// - per character and frame: one amount per joint from the joint angles (FLESH2's measures), 0 straight … 1 fully bent.
// The shader draws ridges across the limb (a derivative bump of a sine over the axial coordinate) scaled by
// zone weight × joint amount, the crease method of FLESH2's skin wrinkles. Pure.
import type { JointAngles } from '../softTissue/flex.ts';

export type WrinkleJoint = 'elbow_l' | 'elbow_r' | 'knee_l' | 'knee_r' | 'hip_l' | 'hip_r' | 'waist';

/** Zone ids (1-based; 0 = no wrinkles) in a fixed order: the per-frame amounts are packed in this order. */
export const WRINKLE_JOINTS: readonly WrinkleJoint[] = ['elbow_l', 'elbow_r', 'knee_l', 'knee_r', 'hip_l', 'hip_r', 'waist'];
export const WRINKLE_SLOTS = 8;

type Vec3 = [number, number, number];

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Bend (rad) where a joint starts folding the fabric and where the fold is full. */
export const WRINKLE_RANGE: Readonly<Record<WrinkleJoint, readonly [number, number]>> = {
  elbow_l: [0.35, 1.9], elbow_r: [0.35, 1.9], knee_l: [0.3, 1.8], knee_r: [0.3, 1.8], hip_l: [0.35, 1.5], hip_r: [0.35, 1.5],
  waist: [0.12, 0.75],
};

/** The angle a joint's wrinkles follow (radians, + = flexed). */
function jointBend(joint: WrinkleJoint, a: JointAngles): number {
  switch (joint) {
    case 'elbow_l': return a.elbow[0];
    case 'elbow_r': return a.elbow[1];
    case 'knee_l': return a.knee[0];
    case 'knee_r': return a.knee[1];
    case 'hip_l': return a.hipFlex[0];
    case 'hip_r': return a.hipFlex[1];
    case 'waist': return a.spineFlex;
  }
}

/** Per-joint wrinkle amounts (0–1, WRINKLE_JOINTS order, padded to WRINKLE_SLOTS) for the angles, × `scale`. */
export function wrinkleAmounts(angles: JointAngles, scale = 1, out = new Float32Array(WRINKLE_SLOTS)): Float32Array {
  out.fill(0);
  const k = Number.isFinite(scale) ? Math.min(2, Math.max(0, scale)) : 1;
  WRINKLE_JOINTS.forEach((joint, i) => {
    const [lo, hi] = WRINKLE_RANGE[joint];
    out[i] = Math.min(1, k * smoothstep(lo, hi, jointBend(joint, angles)));
  });
  return out;
}

/** What the zone builder needs from the body: rest joint heads (bind space, Y up, +Z front, +X the body's left). */
export type RestJoints = Readonly<Record<string, Vec3>>;

interface Limb {
  joint: WrinkleJoint;
  /** Parent joint, the folding joint and the child joint (a polyline through the joint). */
  a: string;
  b: string;
  c: string;
  /** Half width of the fold along the limb (m) and how far from the bone line a vertex may be (m). */
  reach: number;
  radius: number;
  /** Where the fold sits along the limb relative to the joint (m, + toward the child). */
  center: number;
  /** The flexion side (rest space) where the folds gather; null = the side the child bends toward. */
  inner: Vec3 | null;
  /** The limb axis at the joint: the mean of both segments, or the child segment only (the hip: along the thigh). */
  axis: 'mean' | 'child';
}

const LIMBS: readonly Limb[] = [
  { joint: 'elbow_l', a: 'upperarm_l', b: 'lowerarm_l', c: 'hand_l', reach: 0.085, radius: 0.11, center: 0, inner: null, axis: 'mean' },
  { joint: 'elbow_r', a: 'upperarm_r', b: 'lowerarm_r', c: 'hand_r', reach: 0.085, radius: 0.11, center: 0, inner: null, axis: 'mean' },
  { joint: 'knee_l', a: 'thigh_l', b: 'calf_l', c: 'foot_l', reach: 0.1, radius: 0.13, center: 0, inner: [0, 0, -1], axis: 'mean' },
  { joint: 'knee_r', a: 'thigh_r', b: 'calf_r', c: 'foot_r', reach: 0.1, radius: 0.13, center: 0, inner: [0, 0, -1], axis: 'mean' },
  { joint: 'hip_l', a: 'pelvis', b: 'thigh_l', c: 'calf_l', reach: 0.09, radius: 0.16, center: 0.06, inner: [0, 0, 1], axis: 'child' },
  { joint: 'hip_r', a: 'pelvis', b: 'thigh_r', c: 'calf_r', reach: 0.09, radius: 0.16, center: 0.06, inner: [0, 0, 1], axis: 'child' },
];

const sub = (p: Vec3, q: Vec3): Vec3 => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const dot = (p: Vec3, q: Vec3): number => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
const len = (p: Vec3): number => Math.hypot(p[0], p[1], p[2]);
const unit = (p: Vec3, fallback: Vec3): Vec3 => {
  const l = len(p);
  return l > 1e-9 ? [p[0] / l, p[1] / l, p[2] / l] : fallback;
};
const cross = (p: Vec3, q: Vec3): Vec3 => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];

export interface WrinkleZone {
  /** 1-based index into WRINKLE_JOINTS, 0 = none. */
  zone: number;
  weight: number;
  /** Coordinate along the limb from the fold centre (m). */
  axial: number;
  /** Angle around the limb (rad). */
  around: number;
}

const NONE: WrinkleZone = { zone: 0, weight: 0, axial: 0, around: 0 };

/** The strongest zone of a rest point among the garment's joints. */
export function wrinkleZoneOf(p: Vec3, joints: RestJoints, enabled: ReadonlySet<WrinkleJoint>): WrinkleZone {
  let best = NONE;
  for (const limb of LIMBS) {
    if (!enabled.has(limb.joint)) continue;
    const a = joints[limb.a];
    const b = joints[limb.b];
    const c = joints[limb.c];
    if (!a || !b || !c) continue;
    const up = unit(sub(b, a), [0, -1, 0]);
    const down = unit(sub(c, b), [0, -1, 0]);
    const axis = limb.axis === 'child' ? down : unit([up[0] + down[0], up[1] + down[1], up[2] + down[2]], down);
    const rel = sub(p, b);
    const axial = dot(rel, axis) - limb.center;
    const radial: Vec3 = sub(rel, [axis[0] * (axial + limb.center), axis[1] * (axial + limb.center), axis[2] * (axial + limb.center)]);
    const r = len(radial);
    if (r > limb.radius || Math.abs(axial) > limb.reach) continue;
    const env = 1 - smoothstep(limb.reach * 0.45, limb.reach, Math.abs(axial));
    const flexSide = unit(limb.inner ?? sub(down, [axis[0] * dot(down, axis), axis[1] * dot(down, axis), axis[2] * dot(down, axis)]), [0, 0, 1]);
    const side = r > 1e-6 ? dot([radial[0] / r, radial[1] / r, radial[2] / r], flexSide) : 0;
    const weight = env * (0.35 + 0.65 * smoothstep(-0.4, 0.7, side));
    if (weight <= best.weight) continue;
    const ref = unit(cross(axis, flexSide), [1, 0, 0]);
    const around = Math.atan2(dot(radial, ref), dot(radial, flexSide));
    best = { zone: WRINKLE_JOINTS.indexOf(limb.joint) + 1, weight, axial, around };
  }
  if (enabled.has('waist')) {
    const s1 = joints.spine_01;
    const s2 = joints.spine_02;
    if (s1 && s2) {
      const y0 = (s1[1] + s2[1]) / 2;
      const axial = p[1] - y0;
      const front = p[2] - s1[2];
      if (Math.abs(axial) < 0.09 && front > 0) {
        const weight = (1 - smoothstep(0.035, 0.09, Math.abs(axial))) * smoothstep(0.02, 0.09, front);
        if (weight > best.weight) best = { zone: WRINKLE_JOINTS.indexOf('waist') + 1, weight, axial, around: Math.atan2(p[0] - s1[0], front) };
      }
    }
  }
  return best;
}

/**
 * Wrinkle zones of a garment: per vertex (positions in bind space, 3 floats each) the packed zone (zone + 0.9 ×
 * weight, see `packZone`) and the shading pair (axial, around).
 */
export function garmentWrinkleZones(positions: ArrayLike<number>, joints: RestJoints, enabled: readonly WrinkleJoint[]): { zone: Float32Array; shading: Float32Array } {
  const count = Math.floor(positions.length / 3);
  const zone = new Float32Array(count);
  const shading = new Float32Array(count * 2);
  const set = new Set(enabled);
  if (!set.size) return { zone, shading };
  for (let i = 0; i < count; i++) {
    const z = wrinkleZoneOf([positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!], joints, set);
    if (z.zone === 0 || z.weight < 0.02) continue;
    zone[i] = packZone(z.zone, z.weight);
    shading[i * 2] = z.axial;
    shading[i * 2 + 1] = z.around;
  }
  return { zone, shading };
}

/** zone (integer ≥ 0) and weight (0–1) in one float: zone + 0.9 × weight. */
export const packZone = (zone: number, weight: number): number => (zone > 0 ? zone + 0.9 * Math.min(1, Math.max(0, weight)) : 0);

export function unpackZone(v: number): { zone: number; weight: number } {
  const zone = Math.floor(v);
  return { zone, weight: zone > 0 ? Math.min(1, (v - zone) / 0.9) : 0 };
}

/** Wrinkle strength of a packed zone for the frame's amounts (what the shader computes per vertex). */
export function wrinkleStrength(packed: number, amounts: ArrayLike<number>): number {
  const { zone, weight } = unpackZone(packed);
  return zone > 0 ? weight * (amounts[zone - 1] ?? 0) : 0;
}

/** Ridge wavelength (m) and bump height (m) at full strength; CLOTH3 tunes them per fabric. */
export const WRINKLE_WAVELENGTH = 0.032;
export const WRINKLE_HEIGHT = 0.0022;
