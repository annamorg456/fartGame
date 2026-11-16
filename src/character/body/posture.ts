// Back arch (BODY2, SPEC §40.1): a per-character posture value (−1 flat … 1 strong arch), not a morph. It is a constant
// additive rotation applied after the layer stack (§30), so it works in every clip: the pelvis tilts (anterior for an
// arch), the thighs are counter-rotated so the legs keep their pose, the lumbar spine curves back and the upper spine
// counter-rotates so the chest, neck and head keep their orientation. The amount is scaled by the posture of the
// playing clip, so nothing floats or sinks: full while standing or kneeling, half seated or lying on the front, none
// lying on the back. Pure numbers here; posture is applied to bones in animation/mixer/PoseController.ts.

/** Clip postures (manifest `clip.posture`, SPEC §7). */
export type ClipPosture = 'stand' | 'sit' | 'lie_back' | 'lie_front' | 'lie_side' | 'kneel' | 'stacked';

/** Pelvis tilt in degrees at back arch 1 (arch) and −1 (flat back). */
export const ARCH_DEGREES = 12;
export const FLAT_DEGREES = 8;

/** Weight per clip posture (§40.1). Side lying and stacked are not listed in the SPEC: half, like seated. */
export const POSTURE_WEIGHT: Readonly<Record<ClipPosture, number>> = {
  stand: 1, kneel: 1, sit: 0.5, lie_front: 0.5, lie_side: 0.5, stacked: 0.5, lie_back: 0,
};

/**
 * Share of the pelvis tilt per spine bone (negative = curving back). They sum to −1, so the chain above the spine keeps
 * the orientation it had without the arch: the head stays level. The curve is spread over the lumbar joints only: the
 * old shares (−0.9, −0.6, +0.5) folded the back at the waist and tipped the upper back forward (a hunched S-shape).
 */
const SPINE_SHARE: ReadonlyArray<readonly [string, number]> = [
  ['spine_01', -0.55],
  ['spine_02', -0.45],
];

/** Bones whose pose is kept by pre-multiplying the inverse of the pelvis delta (the legs). */
export const COUNTER_BONES: readonly string[] = ['thigh_l', 'thigh_r'];

/** Posture weight for an unknown posture (free standing, still loading): standing. */
export function postureWeight(posture: string | undefined): number {
  return posture && posture in POSTURE_WEIGHT ? POSTURE_WEIGHT[posture as ClipPosture] : 1;
}

/** Weighted posture weight of several base contributors ([posture, share]); standing when none. */
export function blendedPostureWeight(contributors: ReadonlyArray<readonly [string | undefined, number]>): number {
  let total = 0;
  let sum = 0;
  for (const [posture, share] of contributors) {
    if (!(share > 0)) continue;
    total += share;
    sum += share * postureWeight(posture);
  }
  return total > 0 ? sum / total : 1;
}

/** Pelvis tilt in degrees (positive = anterior tilt, the arch) for a back-arch value and posture weight. */
export function pelvisTilt(arch: number, weight: number): number {
  const a = Number.isFinite(arch) ? Math.min(1, Math.max(-1, arch)) : 0;
  const w = Number.isFinite(weight) ? Math.min(1, Math.max(0, weight)) : 0;
  return (a >= 0 ? a * ARCH_DEGREES : a * FLAT_DEGREES) * w;
}

export interface ArchRotations {
  /** Pelvis rotation (degrees, rest-global X = the character's left; positive tilts the top forward). */
  pelvis: number;
  /** Spine rotations in the same axes. */
  spine: Array<[string, number]>;
}

/** The posture offsets for a back-arch value and posture weight (all zero for a neutral back). */
export function archRotations(arch: number, weight: number): ArchRotations {
  const tilt = pelvisTilt(arch, weight);
  if (tilt === 0) return { pelvis: 0, spine: [] };
  return { pelvis: tilt, spine: SPINE_SHARE.map(([bone, share]) => [bone, share * tilt]) };
}
