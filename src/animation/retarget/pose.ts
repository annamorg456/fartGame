// Forward kinematics over plain skeleton data.
import { Matrix4, Quaternion, Vector3 } from 'three';
import type { ClipData, Quat, SkeletonDef, Vec3 } from './types.ts';

export interface WorldPose {
  matrices: Map<string, Matrix4>;
  rotations: Map<string, Quaternion>;
  positions: Map<string, Vector3>;
}

export interface LocalPose {
  rotations: Map<string, Quaternion>;
  positions: Map<string, Vector3>;
}

export function restLocalPose(skeleton: SkeletonDef): LocalPose {
  const rotations = new Map<string, Quaternion>();
  const positions = new Map<string, Vector3>();
  for (const bone of skeleton.bones) {
    rotations.set(bone.name, new Quaternion(...bone.quaternion));
    positions.set(bone.name, new Vector3(...bone.position));
  }
  return { rotations, positions };
}

export function framePose(skeleton: SkeletonDef, clip: ClipData, frame: number): LocalPose {
  const pose = restLocalPose(skeleton);
  for (const [name, track] of Object.entries(clip.tracks)) {
    const r = track.rotations;
    if (r) pose.rotations.set(name, new Quaternion(r[frame * 4], r[frame * 4 + 1], r[frame * 4 + 2], r[frame * 4 + 3]));
    const p = track.positions;
    if (p) pose.positions.set(name, new Vector3(p[frame * 3], p[frame * 3 + 1], p[frame * 3 + 2]));
  }
  return pose;
}

export function worldPose(skeleton: SkeletonDef, local: LocalPose): WorldPose {
  const root = skeleton.rootMatrix ? new Matrix4().fromArray(skeleton.rootMatrix) : new Matrix4();
  const matrices = new Map<string, Matrix4>();
  const rotations = new Map<string, Quaternion>();
  const positions = new Map<string, Vector3>();
  for (const bone of skeleton.bones) {
    const localMatrix = new Matrix4().compose(
      local.positions.get(bone.name) ?? new Vector3(...bone.position),
      local.rotations.get(bone.name) ?? new Quaternion(...bone.quaternion),
      new Vector3(...bone.scale),
    );
    const parent = bone.parent ? matrices.get(bone.parent) : undefined;
    const world = (parent ?? root).clone().multiply(localMatrix);
    matrices.set(bone.name, world);
    const p = new Vector3();
    const q = new Quaternion();
    world.decompose(p, q, new Vector3());
    rotations.set(bone.name, q);
    positions.set(bone.name, p);
  }
  return { matrices, rotations, positions };
}

export const toQuat = (q: Quaternion): Quat => [q.x, q.y, q.z, q.w];
export const toVec3 = (v: Vector3): Vec3 => [v.x, v.y, v.z];
