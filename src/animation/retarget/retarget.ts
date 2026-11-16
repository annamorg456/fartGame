// Skeleton-to-skeleton animation retargeting (SPEC §7.3). Pure math on plain data: used offline by the asset
// pipeline (UAL clips → ss-humanoid-v1) and at runtime for imported rigs (B17).
//
// 1. Align the source rest pose to the target rest pose: rotate each mapped source bone so the direction to its
//    primary child (and, where given, the plane of two secondary children) matches the target. This removes
//    A-pose vs T-pose and bone-roll differences. Bones listed in `keepRest` are not aligned: both rests stand upright,
//    and for the trunk and clavicles the bone directions say where each rig puts its joints, not how the body stands.
// 2. For every frame: delta = sourceWorld(t) · inverse(sourceAlignedRestWorld); targetWorld = delta · targetRestWorld;
//    converted to target local rotations parents-first.
// 3. Hips translation: source hips displacement from rest, scaled by the hip-height ratio.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { framePose, restLocalPose, toQuat, worldPose, type LocalPose } from './pose.ts';
import type { BoneMap, BoneTrack, ClipData, SkeletonDef } from './types.ts';

export interface AlignHints {
  /** Target bone → target child that defines the bone's main direction (needed where a bone has several children). */
  primaryChild?: Record<string, string>;
  /** Target bone → two target children whose difference defines the twist (e.g. the thighs for the pelvis). */
  twistPair?: Record<string, [string, string]>;
  /**
   * Target bones whose source rest is kept as it is (no direction alignment): their world rotation away from the
   * source rest lands on the target rest unchanged. For bones whose rest directions differ by rig convention rather
   * than by posture (an MPFB pelvis→spine_01 leans 33° F / 20° M back, a UAL one 14.5° forward; a UAL clavicle points
   * 38° behind lateral, an MPFB one straight out), where copying the direction tips or retracts the target bone.
   */
  keepRest?: readonly string[];
}

export interface RetargetOptions {
  sourceHips: string;
  targetHips: string;
  hints?: AlignHints;
  /** Remove horizontal hips motion (keeps the vertical bob). */
  inPlace?: boolean;
}

function childrenOf(skeleton: SkeletonDef): Map<string, string[]> {
  const children = new Map<string, string[]>();
  for (const bone of skeleton.bones) {
    if (!bone.parent) continue;
    children.set(bone.parent, [...(children.get(bone.parent) ?? []), bone.name]);
  }
  return children;
}

function rootTransform(skeleton: SkeletonDef): { rotation: Quaternion; scale: number } {
  const rotation = new Quaternion();
  const scale = new Vector3(1, 1, 1);
  if (skeleton.rootMatrix) new Matrix4().fromArray(skeleton.rootMatrix).decompose(new Vector3(), rotation, scale);
  return { rotation, scale: scale.x };
}

const get = <T>(map: Map<string, T>, key: string): T => {
  const value = map.get(key);
  if (value === undefined) throw new Error(`Missing bone "${key}"`);
  return value;
};

/** Rotates the source rest pose so its mapped bones point like the target's (step 1). */
export function alignSourceRest(source: SkeletonDef, target: SkeletonDef, map: BoneMap, hints: AlignHints = {}): LocalPose {
  const pose = restLocalPose(source);
  const targetWorld = worldPose(target, restLocalPose(target));
  const targetChildren = childrenOf(target);
  const targetToSource = new Map(Object.entries(map).map(([s, t]) => [t, s]));
  const sourceRoot = rootTransform(source).rotation;
  const sourceRest = worldPose(source, pose);
  const keep = new Set(hints.keepRest ?? []);

  for (const bone of source.bones) {
    const targetBone = map[bone.name];
    if (!targetBone) continue;
    if (keep.has(targetBone)) {
      // The bone keeps its own rest world rotation even when an aligned parent moved it.
      const parentWorld = bone.parent ? get(worldPose(source, pose).rotations, bone.parent) : sourceRoot;
      pose.rotations.set(bone.name, parentWorld.clone().invert().multiply(get(sourceRest.rotations, bone.name)).normalize());
      continue;
    }
    const mappedChildren = (targetChildren.get(targetBone) ?? []).filter((c) => targetToSource.has(c));
    const primary = hints.primaryChild?.[targetBone] ?? (mappedChildren.length === 1 ? mappedChildren[0] : undefined);
    const sourceChild = primary ? targetToSource.get(primary) : undefined;
    if (!primary || !sourceChild) continue;

    const sourceWorld = worldPose(source, pose);
    const dirS = get(sourceWorld.positions, sourceChild).clone().sub(get(sourceWorld.positions, bone.name));
    const dirT = get(targetWorld.positions, primary).clone().sub(get(targetWorld.positions, targetBone));
    if (dirS.lengthSq() < 1e-12 || dirT.lengthSq() < 1e-12) continue;
    dirS.normalize();
    dirT.normalize();
    const align = new Quaternion().setFromUnitVectors(dirS, dirT);

    const pair = hints.twistPair?.[targetBone];
    const pairS = pair ? [targetToSource.get(pair[0]), targetToSource.get(pair[1])] : [];
    if (pair && pairS[0] && pairS[1]) {
      const side = get(sourceWorld.positions, pairS[0]).clone().sub(get(sourceWorld.positions, pairS[1])).applyQuaternion(align);
      const sideT = get(targetWorld.positions, pair[0]).clone().sub(get(targetWorld.positions, pair[1]));
      side.addScaledVector(dirT, -side.dot(dirT));
      sideT.addScaledVector(dirT, -sideT.dot(dirT));
      if (side.lengthSq() > 1e-12 && sideT.lengthSq() > 1e-12) {
        align.premultiply(new Quaternion().setFromUnitVectors(side.normalize(), sideT.normalize()));
      }
    }

    const newWorld = align.multiply(get(sourceWorld.rotations, bone.name));
    const parentWorld = bone.parent ? get(sourceWorld.rotations, bone.parent) : sourceRoot;
    pose.rotations.set(bone.name, parentWorld.clone().invert().multiply(newWorld).normalize());
  }
  return pose;
}

export function retargetClip(
  source: SkeletonDef, target: SkeletonDef, clip: ClipData, map: BoneMap, options: RetargetOptions,
): ClipData {
  const aligned = worldPose(source, alignSourceRest(source, target, map, options.hints));
  const targetRestLocal = restLocalPose(target);
  const targetRest = worldPose(target, targetRestLocal);
  const sourceRest = worldPose(source, restLocalPose(source));
  const targetToSource = new Map(Object.entries(map).map(([s, t]) => [t, s]));
  const hipsRestS = get(sourceRest.positions, options.sourceHips);
  const hipsRestT = get(targetRest.positions, options.targetHips);
  const heightRatio = hipsRestT.y / hipsRestS.y;
  const targetRoot = rootTransform(target);
  const hipsBone = target.bones.find((b) => b.name === options.targetHips);
  if (!hipsBone) throw new Error(`Target hips "${options.targetHips}" missing`);

  const tracks: Record<string, BoneTrack> = {};
  for (const bone of target.bones) {
    if (targetToSource.has(bone.name)) tracks[bone.name] = { rotations: new Float32Array(clip.frames * 4) };
  }
  const hipsPositions = new Float32Array(clip.frames * 3);
  tracks[hipsBone.name] = { ...tracks[hipsBone.name], positions: hipsPositions };

  const previous = new Map<string, Quaternion>();
  for (let frame = 0; frame < clip.frames; frame++) {
    const sourceWorld = worldPose(source, framePose(source, clip, frame));
    const targetWorld = new Map<string, Quaternion>();
    for (const bone of target.bones) {
      const parentWorld = bone.parent ? get(targetWorld, bone.parent) : targetRoot.rotation;
      const sourceBone = targetToSource.get(bone.name);
      if (!sourceBone) {
        targetWorld.set(bone.name, parentWorld.clone().multiply(get(targetRestLocal.rotations, bone.name)));
        continue;
      }
      const delta = get(sourceWorld.rotations, sourceBone).clone().multiply(get(aligned.rotations, sourceBone).clone().invert());
      const world = delta.multiply(get(targetRest.rotations, bone.name));
      targetWorld.set(bone.name, world);
      const local = parentWorld.clone().invert().multiply(world).normalize();
      const prev = previous.get(bone.name);
      if (prev && prev.dot(local) < 0) local.set(-local.x, -local.y, -local.z, -local.w); // hemisphere continuity
      previous.set(bone.name, local.clone());
      tracks[bone.name]?.rotations?.set(toQuat(local), frame * 4);
    }

    // Hips: world displacement from rest, scaled by hip height, expressed in the hips' parent space.
    const displacement = get(sourceWorld.positions, options.sourceHips).clone().sub(hipsRestS).multiplyScalar(heightRatio);
    if (options.inPlace) displacement.setX(0).setZ(0);
    const parentWorld = hipsBone.parent ? get(targetWorld, hipsBone.parent) : targetRoot.rotation;
    const parentScale = hipsBone.parent ? 1 : targetRoot.scale;
    displacement.applyQuaternion(parentWorld.clone().invert()).divideScalar(parentScale);
    hipsPositions.set([hipsBone.position[0] + displacement.x, hipsBone.position[1] + displacement.y,
      hipsBone.position[2] + displacement.z], frame * 3);
  }
  return { name: clip.name, fps: clip.fps, frames: clip.frames, tracks };
}
