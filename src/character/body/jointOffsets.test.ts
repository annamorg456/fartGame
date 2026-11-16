import { Bone, Matrix4, Quaternion, Skeleton, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { applyJointOffsets, captureJointRest, correctedJoints, jointDeltas } from './jointOffsets.ts';

function expectMatrixClose(a: Matrix4, b: Matrix4): void {
  a.elements.forEach((v, k) => expect(v).toBeCloseTo(b.elements[k]!, 6));
}

function chain(): { skeleton: Skeleton; bones: Bone[] } {
  const root = new Bone();
  root.name = 'root';
  root.position.set(0, 1, 0);
  const arm = new Bone();
  arm.name = 'arm';
  arm.position.set(0.2, 0.3, 0);
  arm.quaternion.setFromAxisAngle(new Vector3(0, 0, 1), -Math.PI / 4);
  const hand = new Bone();
  hand.name = 'hand';
  hand.position.set(0.3, 0, 0);
  root.add(arm);
  arm.add(hand);
  root.updateMatrixWorld(true);
  const bones = [root, arm, hand];
  return { skeleton: new Skeleton(bones), bones }; // three computes inverses from the current world matrices
}

describe('joint offsets', () => {
  it('sums offsets weighted by morph influence', () => {
    const deltas = jointDeltas(['a', 'b'], { wide: { a: [0.1, 0, 0] }, tall: { a: [0, 0.2, 0], b: [0, 0, 1] } }, { wide: 0.5, tall: 1 });
    expect(deltas[0]!.toArray()).toEqual([0.05, 0.2, 0]);
    expect(deltas[1]!.toArray()).toEqual([0, 0, 1]);
  });

  it('returns the original skeleton for zero influences', () => {
    const { skeleton } = chain();
    const rest = captureJointRest(skeleton);
    const { inverses } = correctedJoints(rest, rest.names.map(() => new Vector3()));
    inverses.forEach((m, i) => expectMatrixClose(m, skeleton.boneInverses[i]!));
  });

  it('moves the joint and keeps the rest pose an identity skin transform', () => {
    const { skeleton, bones } = chain();
    const rest = captureJointRest(skeleton);
    applyJointOffsets(skeleton, rest, { wide: { arm: [0.1, 0, 0], hand: [0.1, 0, 0] } }, { wide: 1 });
    bones[0]!.updateMatrixWorld(true);
    // At rest, bone world × new inverse bind must be identity (mesh stays at its morphed rest shape).
    for (let i = 0; i < bones.length; i++) {
      expectMatrixClose(bones[i]!.matrixWorld.clone().multiply(skeleton.boneInverses[i]!), new Matrix4());
    }
    expect(new Vector3().setFromMatrixPosition(bones[1]!.matrixWorld).x).toBeCloseTo(0.3, 6);
    // Rotations are untouched.
    expect(bones[1]!.quaternion.equals(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -Math.PI / 4))).toBe(true);
  });
});
