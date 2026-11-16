// Rotations in the character's rest-global axes, carried by the parent bone (the convention of the authored poses,
// SPEC §7.2): local' = local · W_rest⁻¹ · R · W_rest. X = the character's left, Y = up, Z = forward. Used by the
// tweaks (torso twist, head tilt), the body-aware correctives and the hand-grip overlay.
import { Euler, Matrix4, Quaternion, type Skeleton, Vector3 } from 'three';

const DEG = Math.PI / 180;

/** Rest world rotations (bind space) of every bone, by name, from the inverse bind matrices. */
export function restRotations(skeleton: Skeleton): Map<string, Quaternion> {
  const out = new Map<string, Quaternion>();
  const m = new Matrix4();
  const p = new Vector3();
  const s = new Vector3();
  skeleton.bones.forEach((bone, i) => {
    const inverse = skeleton.boneInverses[i];
    if (!inverse) return;
    const q = new Quaternion();
    m.copy(inverse).invert().decompose(p, q, s);
    out.set(bone.name, q);
  });
  return out;
}

/** The local delta for Euler degrees (order XYZ) around rest-global axes: W_rest⁻¹ · R · W_rest. */
export function carriedDelta(rest: Quaternion, degrees: readonly [number, number, number], out = new Quaternion()): Quaternion {
  const r = new Quaternion().setFromEuler(new Euler(degrees[0] * DEG, degrees[1] * DEG, degrees[2] * DEG, 'XYZ'));
  return out.copy(rest).invert().multiply(r).multiply(rest);
}

/** Multiplies a bone's local rotation by the carried delta (no-op for zero angles). */
export function applyCarried(local: Quaternion, rest: Quaternion | undefined, degrees: readonly [number, number, number]): void {
  if (!rest || (degrees[0] === 0 && degrees[1] === 0 && degrees[2] === 0)) return;
  local.multiply(carriedDelta(rest, degrees)).normalize();
}
