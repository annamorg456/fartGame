// Body proxy capsules (SPEC §28.3, B10): 12 capsules on the ss-humanoid-v1 bones (pelvis, abdomen, chest, head, thighs,
// shins, upper arms, forearms) that stand in for the body in contact checks (blankets BL1, stacking S1, lift out of
// clipping ATT2). Radii come from the body sliders and scale with height; they are recomputed when the body changes,
// the segments follow the posed bones every frame (BodyProxy.ts). Pure: no three.js.
import type { BodyParams, Sex } from '../body/params.ts';

type Vec3 = [number, number, number];

/** One end of a capsule: a bone head, optionally pushed along the direction from `from` to `bone` (end bones). */
export interface CapsuleEnd {
  bone: string;
  /** Extrapolate: end = bone + (bone − from) × extend (the head top, beyond the last joint). */
  from?: string;
  extend?: number;
  /** Interpolate toward another bone: end = bone + (toward − bone) × t (shorten a segment so it stays inside the body). */
  toward?: string;
  t?: number;
}

export type CapsuleGroup = 'pelvis' | 'spine' | 'chest' | 'head' | 'thigh' | 'shin' | 'upperarm' | 'forearm';

export interface CapsuleDef {
  id: string;
  group: CapsuleGroup;
  a: CapsuleEnd;
  b: CapsuleEnd;
}

export const CAPSULES: readonly CapsuleDef[] = [
  { id: 'pelvis', group: 'pelvis', a: { bone: 'thigh_l', toward: 'thigh_r', t: 0.1 }, b: { bone: 'thigh_r', toward: 'thigh_l', t: 0.1 } },
  { id: 'spine', group: 'spine', a: { bone: 'spine_01' }, b: { bone: 'spine_03' } },
  { id: 'chest', group: 'chest', a: { bone: 'spine_03' }, b: { bone: 'neck_01', toward: 'spine_03', t: 0.25 } },
  { id: 'head', group: 'head', a: { bone: 'head', toward: 'neck_01', t: -0.25 }, b: { bone: 'head', from: 'neck_01', extend: 0.6 } },
  { id: 'thigh_l', group: 'thigh', a: { bone: 'thigh_l' }, b: { bone: 'calf_l' } },
  { id: 'thigh_r', group: 'thigh', a: { bone: 'thigh_r' }, b: { bone: 'calf_r' } },
  { id: 'shin_l', group: 'shin', a: { bone: 'calf_l' }, b: { bone: 'foot_l' } },
  { id: 'shin_r', group: 'shin', a: { bone: 'calf_r' }, b: { bone: 'foot_r' } },
  { id: 'upperarm_l', group: 'upperarm', a: { bone: 'upperarm_l' }, b: { bone: 'lowerarm_l' } },
  { id: 'upperarm_r', group: 'upperarm', a: { bone: 'upperarm_r' }, b: { bone: 'lowerarm_r' } },
  { id: 'forearm_l', group: 'forearm', a: { bone: 'lowerarm_l' }, b: { bone: 'hand_l' } },
  { id: 'forearm_r', group: 'forearm', a: { bone: 'lowerarm_r' }, b: { bone: 'hand_r' } },
];

/**
 * Radii (m) at the neutral body and height 1, per sex. First values were measured on the B5 bodies; BODY1 scaled each
 * group by how much thicker or thinner the built base bodies are there (`npm run pipeline -- proxy-radii`, the mean of
 * the median and 80th percentile ratios): female chest ×1.09, thighs ×1.07, pelvis ×1.03; male upper arms ×1.15,
 * forearms ×1.05, thighs ×1.05, chest ×1.03, pelvis ×0.94 and abdomen ×0.95 (narrower waist).
 */
const BASE_RADIUS: Record<Sex, Record<CapsuleGroup, number>> = {
  female: { pelvis: 0.108, spine: 0.112, chest: 0.13, head: 0.09, thigh: 0.077, shin: 0.049, upperarm: 0.043, forearm: 0.034 },
  male: { pelvis: 0.099, spine: 0.114, chest: 0.139, head: 0.095, thigh: 0.077, shin: 0.055, upperarm: 0.055, forearm: 0.042 },
};

/**
 * BODY2 (SPEC §40.1): how the shaping sliders widen a group, measured with `npm run pipeline -- proxy-radii --morphs`
 * (the change of the 80th-percentile thickness per morph at influence 1, up/down averaged, then the mean of both sexes;
 * F/M: glute size 0.084/0.009, projection 0.048/0, lower fullness 0.021/0, width 0/0.009, upper back width 0.006/0.02,
 * love handles 0.007/0, outer thigh 0.017/0, inner thigh 0/0.026, calves 0.174/0.192). Torso length moves joints, so its
 * thickness numbers are not meaningful; it changes no radius.
 */
const SHAPE_FACTORS: Partial<Record<CapsuleGroup, Partial<Record<keyof BodyParams, number>>>> = {
  pelvis: { gluteSize: 0.047, gluteProjection: 0.024, gluteLower: 0.01, gluteWidth: 0.005 },
  spine: { loveHandles: 0.004 },
  chest: { backWidth: 0.013 },
  thigh: { outerThigh: 0.009, innerThigh: 0.013 },
  shin: { calves: 0.183 },
};

/**
 * How each slider widens a group: radius × (1 + Σ k × slider), sliders in [−1, 1]. Weight widens everything (most on
 * the trunk), muscle the limbs and chest, the regional sliders their own region.
 */
const FACTORS: Record<CapsuleGroup, Partial<Record<keyof BodyParams, number>>> = {
  pelvis: { weight: 0.3, hips: 0.18, muscle: 0.04, ...SHAPE_FACTORS.pelvis },
  spine: { weight: 0.42, waist: 0.2, muscle: 0.04, ...SHAPE_FACTORS.spine },
  chest: { weight: 0.3, chest: 0.12, shoulders: 0.08, muscle: 0.08, ...SHAPE_FACTORS.chest },
  head: { weight: 0.04 },
  thigh: { weight: 0.35, legThickness: 0.25, muscle: 0.1, hips: 0.05, ...SHAPE_FACTORS.thigh },
  shin: { weight: 0.22, legThickness: 0.2, muscle: 0.08, ...SHAPE_FACTORS.shin },
  upperarm: { weight: 0.38, armThickness: 0.28, muscle: 0.14 },
  forearm: { weight: 0.25, armThickness: 0.22, muscle: 0.1 },
};

const clampUnit = (v: number): number => Math.min(1, Math.max(-1, Number.isFinite(v) ? v : 0));

/** Capsule radius for a body (m, already scaled by the body's height). */
export function capsuleRadius(group: CapsuleGroup, body: BodyParams, sex: Sex): number {
  let f = 1;
  for (const [key, k] of Object.entries(FACTORS[group]) as Array<[keyof BodyParams, number]>) f += k * clampUnit(body[key]);
  const height = Number.isFinite(body.height) && body.height > 0 ? body.height : 1;
  return Math.max(0.01, BASE_RADIUS[sex][group] * Math.max(0.3, f) * height);
}

/** Every capsule's radius for a body (recomputed when body params change). */
export function capsuleRadii(body: BodyParams, sex: Sex): Record<string, number> {
  return Object.fromEntries(CAPSULES.map((c) => [c.id, capsuleRadius(c.group, body, sex)]));
}

/** Resolves a capsule end from bone positions (world or any common space). Null when a bone is missing. */
export function capsuleEnd(end: CapsuleEnd, joint: (bone: string) => Vec3 | null): Vec3 | null {
  const p = joint(end.bone);
  if (!p) return null;
  if (end.from && end.extend !== undefined) {
    const q = joint(end.from);
    if (!q) return p;
    return [p[0] + (p[0] - q[0]) * end.extend, p[1] + (p[1] - q[1]) * end.extend, p[2] + (p[2] - q[2]) * end.extend];
  }
  if (end.toward && end.t !== undefined) {
    const q = joint(end.toward);
    if (!q) return p;
    return [p[0] + (q[0] - p[0]) * end.t, p[1] + (q[1] - p[1]) * end.t, p[2] + (q[2] - p[2]) * end.t];
  }
  return p;
}

export interface Capsule {
  id: string;
  a: Vec3;
  b: Vec3;
  radius: number;
}

/** Distance from a point to a capsule's surface (negative inside). */
export function capsuleDistance(c: Capsule, p: Vec3): number {
  const ab: Vec3 = [c.b[0] - c.a[0], c.b[1] - c.a[1], c.b[2] - c.a[2]];
  const ap: Vec3 = [p[0] - c.a[0], p[1] - c.a[1], p[2] - c.a[2]];
  const l2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
  const t = l2 > 0 ? Math.min(1, Math.max(0, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / l2)) : 0;
  const d: Vec3 = [ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t];
  return Math.hypot(d[0], d[1], d[2]) - c.radius;
}
