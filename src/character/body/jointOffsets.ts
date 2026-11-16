// Corrective skeleton for body morphs (SPEC §5.3). Morph targets move vertices but not bones, so every morph
// also carries per-joint rest offsets. Here the rest joints are rebuilt from the morph influences:
//   J0 = inverse(original inverse bind matrix)  (joint rest transform in skin space)
//   J1 = J0 with its translation moved by Σ influence × offset
//   new inverse bind = inverse(J1); bone local rest position = (inverse(J1 parent) × J1).translation
// Rest rotations and scales never change. Clips are rotation-only (except the pelvis), so posing rotates around
// the corrected joints.
import { type Matrix4, Vector3, type Skeleton } from 'three';

/** morph name → bone name → offset in skin space (glTF Y-up metres). */
export type JointOffsets = Record<string, Record<string, [number, number, number]>>;

export interface JointRest {
  names: string[];
  /** Index of each bone's parent within the skeleton, or -1 when the parent is not a skeleton bone. */
  parentIndex: number[];
  /** Joint rest transforms in skin space (inverse of the original inverse bind matrices). */
  restJoints: Matrix4[];
}

export function captureJointRest(skeleton: Skeleton): JointRest {
  const index = new Map(skeleton.bones.map((bone, i) => [bone, i]));
  return {
    names: skeleton.bones.map((b) => b.name),
    parentIndex: skeleton.bones.map((b) => (b.parent ? (index.get(b.parent as never) ?? -1) : -1)),
    restJoints: skeleton.boneInverses.map((m) => m.clone().invert()),
  };
}

/** Summed offset per bone for the given morph influences. */
export function jointDeltas(names: string[], offsets: JointOffsets, influences: Record<string, number>): Vector3[] {
  const deltas = names.map(() => new Vector3());
  const lookup = new Map(names.map((n, i) => [n, i]));
  for (const [morph, weight] of Object.entries(influences)) {
    if (!weight) continue;
    for (const [bone, offset] of Object.entries(offsets[morph] ?? {})) {
      const i = lookup.get(bone);
      if (i !== undefined) deltas[i]!.add(new Vector3(...offset).multiplyScalar(weight));
    }
  }
  return deltas;
}

/** Pure part: new inverse bind matrices and bone-local rest positions for the given deltas. */
export function correctedJoints(rest: JointRest, deltas: Vector3[]): { inverses: Matrix4[]; localPositions: Vector3[] } {
  const joints = rest.restJoints.map((j, i) => {
    const moved = j.clone();
    const d = deltas[i];
    if (d) moved.setPosition(new Vector3().setFromMatrixPosition(j).add(d));
    return moved;
  });
  const inverses = joints.map((j) => j.clone().invert());
  const localPositions = joints.map((j, i) => {
    const parent = rest.parentIndex[i] ?? -1;
    const local = parent >= 0 ? inverses[parent]!.clone().multiply(j) : j;
    return new Vector3().setFromMatrixPosition(local);
  });
  return { inverses, localPositions };
}

/** Applies the corrected rest skeleton for the given morph influences (cheap: ~70 bones). */
export function applyJointOffsets(skeleton: Skeleton, rest: JointRest, offsets: JointOffsets, influences: Record<string, number>): void {
  const { inverses, localPositions } = correctedJoints(rest, jointDeltas(rest.names, offsets, influences));
  skeleton.bones.forEach((bone, i) => {
    skeleton.boneInverses[i]!.copy(inverses[i]!);
    bone.position.copy(localPositions[i]!);
  });
}
