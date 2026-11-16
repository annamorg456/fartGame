// Runtime retargeting (SPEC §7.3, B17): the same alignment and world-delta math as the offline clip library, used
// twice for imported humanoids.
//   - LiveRetarget copies a posed ss-humanoid-v1 skeleton (the hidden proxy the pose runtime drives: clips, layers,
//     timeline, look-at, talking) onto an imported rig every frame: for each mapped bone,
//     targetWorld = sourceWorld · alignedSourceRest⁻¹ · targetRest; unmapped bones keep their rest rotation; the hips
//     move by the proxy's pelvis displacement scaled by the hip-height ratio.
//   - retargetToSs turns an imported rig's own animation into an ss clip (sampled at 30 fps, retargetClip), so it plays
//     through the same pipeline as our clips ("From this model" in the Pose tab and on the clip rows).
// Rotations are compared in one space per side: both spaces must face the same way (+Z forward, Y up).
import {
  AnimationClip, AnimationMixer, type Bone, Matrix4, type Object3D, Quaternion, QuaternionKeyframeTrack, Vector3,
  VectorKeyframeTrack,
} from 'three';
import { boneParent, liveSkeletonDef, orderBones, readPose, relativeMatrix, roleHints } from './live.ts';
import { worldPose, restLocalPose } from './pose.ts';
import { alignSourceRest, retargetClip } from './retarget.ts';
import type { BoneMap, BoneTrack, ClipData, SkeletonDef } from './types.ts';

/** Role (ss bone name) → bone of the imported rig. */
export type RoleMap = Record<string, string>;

export interface RigSide {
  bones: readonly Bone[];
  /** The space rotations and positions are compared in (static relative to the bones' non-bone parents). */
  space: Object3D;
}

interface SourceJoint {
  bone: Bone;
  parent: number;
  staticParent: Quaternion;
}

interface TargetJoint {
  bone: Bone;
  parent: number;
  staticParent: Quaternion;
  restLocal: Quaternion;
  rest: Quaternion;
  /** Index of the source joint driving it (-1 = unmapped) and that joint's inverse aligned rest rotation. */
  source: number;
  alignedInv: Quaternion;
}

const M = new Matrix4();
const P = new Vector3();
const S = new Vector3();
const Q = new Quaternion();
const D = new Vector3();

function staticParentRotation(bone: Bone, set: ReadonlySet<Bone>, space: Object3D): Quaternion {
  const q = new Quaternion();
  if (boneParent(bone, set) || !bone.parent) return q;
  relativeMatrix(bone.parent, space, M).decompose(P, q, S);
  return q;
}

export class LiveRetarget {
  private readonly sources: SourceJoint[];
  private readonly targets: TargetJoint[];
  private readonly sw: Quaternion[];
  private readonly tw: Quaternion[];
  private readonly hips: { source: Bone; target: TargetJoint; index: number; sourceRest: Vector3; restPosition: Vector3; ratio: number; parentScale: number } | null;

  /** `map`: source (ss) bone → target bone. Both rigs must be in their rest pose. */
  constructor(private readonly source: RigSide, private readonly target: RigSide, map: RoleMap) {
    const srcOrdered = orderBones(source.bones);
    const tgtOrdered = orderBones(target.bones);
    const srcSet = new Set(srcOrdered);
    const tgtSet = new Set(tgtOrdered);
    const srcDef = liveSkeletonDef(srcOrdered, source.space);
    const tgtDef = liveSkeletonDef(tgtOrdered, target.space);
    const known = new Set(tgtOrdered.map((b) => b.name));
    const clean: BoneMap = {};
    for (const [s, t] of Object.entries(map)) if (known.has(t) && srcOrdered.some((b) => b.name === s)) clean[s] = t;
    const hints = roleHints((role) => clean[role]);
    const aligned = worldPose(srcDef, alignSourceRest(srcDef, tgtDef, clean, hints));
    const tgtRest = worldPose(tgtDef, restLocalPose(tgtDef));

    const srcIndex = new Map(srcOrdered.map((b, i) => [b, i]));
    const srcByName = new Map(srcOrdered.map((b, i) => [b.name, i]));
    this.sources = srcOrdered.map((bone) => {
      const parent = boneParent(bone, srcSet);
      return { bone, parent: parent ? srcIndex.get(parent)! : -1, staticParent: staticParentRotation(bone, srcSet, source.space) };
    });
    const tgtIndex = new Map(tgtOrdered.map((b, i) => [b, i]));
    const targetToSource = new Map(Object.entries(clean).map(([s, t]) => [t, s]));
    this.targets = tgtOrdered.map((bone) => {
      const parent = boneParent(bone, tgtSet);
      const sourceName = targetToSource.get(bone.name);
      const alignedRest = sourceName ? aligned.rotations.get(sourceName) : undefined;
      return {
        bone, parent: parent ? tgtIndex.get(parent)! : -1, staticParent: staticParentRotation(bone, tgtSet, target.space),
        restLocal: bone.quaternion.clone(), rest: tgtRest.rotations.get(bone.name)?.clone() ?? new Quaternion(),
        source: sourceName ? srcByName.get(sourceName) ?? -1 : -1, alignedInv: alignedRest ? alignedRest.clone().invert() : new Quaternion(),
      };
    });
    this.sw = this.sources.map(() => new Quaternion());
    this.tw = this.targets.map(() => new Quaternion());

    const hipsName = clean.pelvis;
    const srcHips = srcOrdered.find((b) => b.name === 'pelvis');
    const tgtIdx = hipsName ? this.targets.findIndex((t) => t.bone.name === hipsName) : -1;
    const sourceRest = worldPose(srcDef, restLocalPose(srcDef)).positions.get('pelvis');
    const targetRest = hipsName ? tgtRest.positions.get(hipsName) : undefined;
    if (srcHips && tgtIdx >= 0 && sourceRest && targetRest && Math.abs(sourceRest.y) > 1e-6) {
      const joint = this.targets[tgtIdx]!;
      const parentNode = joint.bone.parent;
      let parentScale = 1;
      if (parentNode) {
        relativeMatrix(parentNode, target.space, M).decompose(P, Q, S);
        parentScale = Math.abs(S.x) > 1e-9 ? S.x : 1;
      }
      this.hips = {
        source: srcHips, target: joint, index: tgtIdx, sourceRest: sourceRest.clone(), restPosition: joint.bone.position.clone(),
        ratio: targetRest.y / sourceRest.y, parentScale,
      };
    } else {
      this.hips = null;
    }
  }

  /** Copies the source pose onto the target rig. */
  apply(): void {
    const { sources, targets, sw, tw } = this;
    for (let i = 0; i < sources.length; i++) {
      const j = sources[i]!;
      sw[i]!.copy(j.parent >= 0 ? sw[j.parent]! : j.staticParent).multiply(j.bone.quaternion);
    }
    for (let i = 0; i < targets.length; i++) {
      const j = targets[i]!;
      const parent = j.parent >= 0 ? tw[j.parent]! : j.staticParent;
      if (j.source >= 0) {
        tw[i]!.copy(sw[j.source]!).multiply(j.alignedInv).multiply(j.rest);
        j.bone.quaternion.copy(Q.copy(parent).invert().multiply(tw[i]!));
      } else {
        j.bone.quaternion.copy(j.restLocal);
        tw[i]!.copy(parent).multiply(j.restLocal);
      }
    }
    const hips = this.hips;
    if (!hips) return;
    hips.source.updateWorldMatrix(true, false);
    this.source.space.updateWorldMatrix(true, false);
    relativeMatrix(hips.source, this.source.space, M);
    D.setFromMatrixPosition(M).sub(hips.sourceRest).multiplyScalar(hips.ratio);
    const parent = hips.target.parent >= 0 ? tw[hips.target.parent]! : hips.target.staticParent;
    D.applyQuaternion(Q.copy(parent).invert()).divideScalar(hips.parentScale);
    hips.target.bone.position.copy(hips.restPosition).add(D);
  }

  /**
   * The local rotation that gives a child of `targetBone` the world rotation of the source bone driving it (anchors in
   * our bones' axes ride on imported bones), or null when the bone is unmapped.
   */
  anchorRotation(targetBone: string): Quaternion | null {
    const j = this.targets.find((t) => t.bone.name === targetBone && t.source >= 0);
    return j ? j.rest.clone().invert().multiply(j.alignedInv.clone().invert()) : null;
  }

  /** Puts the target rig back in its rest pose. */
  reset(): void {
    for (const j of this.targets) j.bone.quaternion.copy(j.restLocal);
    if (this.hips) this.hips.target.bone.position.copy(this.hips.restPosition);
  }
}

/** Plain clip data of `clip` played on a rig (sampled at `fps`, at most `maxSeconds`), in `space`. */
export function sampleClip(clip: AnimationClip, root: Object3D, ordered: readonly Bone[], space: Object3D, fps = 30, maxSeconds = 60): ClipData {
  const rest = ordered.map((b) => ({ p: b.position.clone(), q: b.quaternion.clone(), s: b.scale.clone() }));
  const frames = Math.max(2, Math.min(Math.round(maxSeconds * fps), Math.round(clip.duration * fps) + 1));
  const tracks: Record<string, BoneTrack> = {};
  for (const bone of ordered) tracks[bone.name] = { rotations: new Float32Array(frames * 4), positions: new Float32Array(frames * 3) };
  const mixer = new AnimationMixer(root);
  const action = mixer.clipAction(clip);
  action.play();
  try {
    for (let f = 0; f < frames; f++) {
      // Just short of the end: a looping action wraps back to its first frame at exactly the duration.
      mixer.setTime(Math.min(clip.duration * (1 - 1e-6), f / fps));
      const pose = readPose(ordered, space);
      ordered.forEach((bone, i) => {
        const track = tracks[bone.name]!;
        track.rotations!.set(pose[i]!.quaternion, f * 4);
        track.positions!.set(pose[i]!.position, f * 3);
      });
    }
  } finally {
    action.stop();
    mixer.uncacheRoot(root);
    ordered.forEach((bone, i) => {
      bone.position.copy(rest[i]!.p);
      bone.quaternion.copy(rest[i]!.q);
      bone.scale.copy(rest[i]!.s);
    });
    space.updateWorldMatrix(true, true);
  }
  return { name: clip.name, fps, frames, tracks };
}

/** Plain clip data → a three.js clip (rotations of every track, positions only where given). */
export function toAnimationClip(data: ClipData, name: string): AnimationClip {
  const times = Float32Array.from({ length: data.frames }, (_, f) => f / data.fps);
  const tracks = [];
  for (const [bone, track] of Object.entries(data.tracks)) {
    if (track.rotations) tracks.push(new QuaternionKeyframeTrack(`${bone}.quaternion`, times, track.rotations));
    if (track.positions) tracks.push(new VectorKeyframeTrack(`${bone}.position`, times, track.positions));
  }
  return new AnimationClip(name, (data.frames - 1) / data.fps, tracks);
}

/**
 * An imported rig's own animation as an ss-humanoid-v1 clip: sampled on the rig (`imported.root` animates; it is put
 * back in its rest pose afterwards) and retargeted onto the ss skeleton (`ss`, at rest). `map`: role → imported bone.
 */
export function retargetToSs(clip: AnimationClip, imported: RigSide & { root: Object3D }, ss: RigSide, map: RoleMap, name: string): AnimationClip {
  const impOrdered = orderBones(imported.bones);
  const ssOrdered = orderBones(ss.bones);
  const impDef: SkeletonDef = liveSkeletonDef(impOrdered, imported.space);
  const ssDef: SkeletonDef = liveSkeletonDef(ssOrdered, ss.space);
  const ssNames = new Set(ssOrdered.map((b) => b.name));
  const impNames = new Set(impOrdered.map((b) => b.name));
  const reverse: BoneMap = {};
  for (const [role, bone] of Object.entries(map)) if (ssNames.has(role) && impNames.has(bone)) reverse[bone] = role;
  const hips = map.pelvis;
  if (!hips || !reverse[hips]) throw new Error('The hips are not mapped');
  const data = sampleClip(clip, imported.root, impOrdered, imported.space);
  const hints = roleHints((role) => (Object.values(reverse).includes(role) ? role : undefined));
  const out = retargetClip(impDef, ssDef, data, reverse, { sourceHips: hips, targetHips: 'pelvis', hints });
  return toAnimationClip(out, name);
}
