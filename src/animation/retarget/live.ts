// Live three.js skeletons as plain retarget data (SPEC §7.3, B17): bone order, the rest skeleton in a chosen space and
// per-pose reads, plus the alignment hints of a role map. Root bones carry their (non-bone) parents' transform, so a
// rig whose armature node is rotated or scaled (FBX centimetres, Z-up exports) lands in the same space as ours.
import { type Bone, Matrix4, type Object3D, Quaternion, Vector3 } from 'three';
import type { AlignHints } from './retarget.ts';
import type { Quat, SkeletonDef, Vec3 } from './types.ts';

const M = new Matrix4();
const INV = new Matrix4();

/** Bones parents-first (stable for siblings). */
export function orderBones(bones: readonly Bone[]): Bone[] {
  const set = new Set(bones);
  const depth = (bone: Bone): number => {
    let d = 0;
    for (let p = bone.parent; p && set.has(p as Bone); p = p.parent) d++;
    return d;
  };
  return bones.map((bone, i) => ({ bone, i, d: depth(bone) })).sort((a, b) => a.d - b.d || a.i - b.i).map((e) => e.bone);
}

/** The parent of a bone inside the set, or null for root bones. */
export function boneParent(bone: Bone, set: ReadonlySet<Bone>): Bone | null {
  return bone.parent && set.has(bone.parent as Bone) ? (bone.parent as Bone) : null;
}

/** The matrix of `node` relative to `space` (both world matrices must be current). */
export function relativeMatrix(node: Object3D, space: Object3D, out = new Matrix4()): Matrix4 {
  return out.copy(INV.copy(space.matrixWorld).invert()).multiply(node.matrixWorld);
}

/** Local transforms of the bones in their current pose; root bones are expressed in `space`. */
export function readPose(ordered: readonly Bone[], space: Object3D): Array<{ position: Vec3; quaternion: Quat; scale: Vec3 }> {
  space.updateWorldMatrix(true, true);
  const set = new Set(ordered);
  const p = new Vector3();
  const q = new Quaternion();
  const s = new Vector3();
  return ordered.map((bone) => {
    if (boneParent(bone, set)) {
      return { position: bone.position.toArray() as Vec3, quaternion: bone.quaternion.toArray() as Quat, scale: bone.scale.toArray() as Vec3 };
    }
    relativeMatrix(bone, space, M).decompose(p, q, s);
    return { position: p.toArray() as Vec3, quaternion: q.toArray() as Quat, scale: s.toArray() as Vec3 };
  });
}

/** The skeleton of `bones` in their current pose (call it at rest), in `space`. */
export function liveSkeletonDef(ordered: readonly Bone[], space: Object3D): SkeletonDef {
  const set = new Set(ordered);
  const pose = readPose(ordered, space);
  return {
    bones: ordered.map((bone, i) => ({ name: bone.name, parent: boneParent(bone, set)?.name ?? null, ...pose[i]! })),
  };
}

/** Each role's chain successors: the first mapped one defines the bone's direction (gaps in the map are skipped). */
const CHAIN: Record<string, readonly string[]> = {
  pelvis: ['spine_01', 'spine_02', 'spine_03', 'neck_01'],
  spine_01: ['spine_02', 'spine_03', 'neck_01'],
  spine_02: ['spine_03', 'neck_01'],
  spine_03: ['neck_01', 'head'],
  neck_01: ['head'],
};
for (const s of ['l', 'r']) {
  Object.assign(CHAIN, {
    [`clavicle_${s}`]: [`upperarm_${s}`], [`upperarm_${s}`]: [`lowerarm_${s}`], [`lowerarm_${s}`]: [`hand_${s}`],
    [`hand_${s}`]: [`middle_01_${s}`, `ring_01_${s}`, `index_01_${s}`], [`thigh_${s}`]: [`calf_${s}`], [`calf_${s}`]: [`foot_${s}`],
    [`foot_${s}`]: [`ball_${s}`],
  });
  for (const f of ['thumb', 'index', 'middle', 'ring', 'pinky']) Object.assign(CHAIN, { [`${f}_01_${s}`]: [`${f}_02_${s}`], [`${f}_02_${s}`]: [`${f}_03_${s}`] });
}

/**
 * Alignment hints (retarget.ts) for a role map, keyed by the names `named` gives each mapped role (the target rig's
 * bone names). Every chain bone points at its next mapped successor; the hips, the top spine bone and the hands get a
 * twist pair.
 */
export function roleHints(named: (role: string) => string | undefined): AlignHints {
  const primaryChild: Record<string, string> = {};
  const twistPair: Record<string, [string, string]> = {};
  for (const [role, next] of Object.entries(CHAIN)) {
    const bone = named(role);
    const child = next.map(named).find((n) => n !== undefined);
    if (bone && child) primaryChild[bone] = child;
  }
  const pair = (bone: string | undefined, a: string, b: string): void => {
    const na = named(a);
    const nb = named(b);
    if (bone && na && nb) twistPair[bone] = [na, nb];
  };
  pair(named('pelvis'), 'thigh_l', 'thigh_r');
  const top = named('spine_03') ?? named('spine_02') ?? named('spine_01');
  if (named('clavicle_l') && named('clavicle_r')) pair(top, 'clavicle_l', 'clavicle_r');
  else pair(top, 'upperarm_l', 'upperarm_r');
  for (const s of ['l', 'r']) pair(named(`hand_${s}`), `index_01_${s}`, `pinky_01_${s}`);
  return { primaryChild, twistPair };
}
