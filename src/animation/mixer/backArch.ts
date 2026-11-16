// BODY2 (SPEC §40.1): the back-arch posture offset of the pose runtime (PoseController), after every layer: pelvis tilt
// with the thighs counter-rotated, lumbar curve counter-rotated in the upper spine, scaled by the posture of the base
// contributors (each clip's posture and its weight).
import { type Bone, Quaternion } from 'three';
import { archRotations, blendedPostureWeight, COUNTER_BONES } from '../../character/body/posture.ts';
import { applyCarried, carriedDelta } from '../tweaks/carried.ts';

const ARCH_DELTA = new Quaternion();
const ARCH_INVERSE = new Quaternion();

export function applyBackArch(
  bones: ReadonlyMap<string, Bone>, rest: ReadonlyMap<string, Quaternion>, arch: number, contributors: Array<[string | undefined, number]>,
): void {
  if (!arch) return;
  const r = archRotations(arch, blendedPostureWeight(contributors));
  const pelvis = bones.get('pelvis');
  const pelvisRest = rest.get('pelvis');
  if (r.pelvis === 0 || !pelvis || !pelvisRest) return;
  const delta = carriedDelta(pelvisRest, [r.pelvis, 0, 0], ARCH_DELTA);
  pelvis.quaternion.multiply(delta).normalize();
  // Pre-multiplying the inverse keeps each thigh's world rotation exactly as the clip posed it.
  ARCH_INVERSE.copy(delta).invert();
  for (const name of COUNTER_BONES) bones.get(name)?.quaternion.premultiply(ARCH_INVERSE).normalize();
  for (const [name, degrees] of r.spine) {
    const bone = bones.get(name);
    if (bone) applyCarried(bone.quaternion, rest.get(name), [degrees, 0, 0]);
  }
}
