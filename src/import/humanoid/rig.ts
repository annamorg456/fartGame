// The rig of an imported model (SPEC §12, B17): its bones (the union of every skinned mesh's skeleton), the main
// skinned mesh, facing and hip height. three.js only, no React.
import { type Bone, Box3, Matrix4, type Object3D, type SkinnedMesh, Vector3 } from 'three';
import type { ImportedHumanoid } from '../../document/types.ts';
import { cleanRoleMap } from './roles.ts';
import { detectHumanoid, looksLikeCharacterRig, type RigBone } from './detect.ts';

function isSkinned(node: Object3D): node is SkinnedMesh {
  return (node as SkinnedMesh).isSkinnedMesh === true;
}

/** Every skinned mesh under `root`. */
export function skinnedMeshes(root: Object3D): SkinnedMesh[] {
  const out: SkinnedMesh[] = [];
  root.traverse((node) => {
    if (isSkinned(node)) out.push(node);
  });
  return out;
}

/** The bones of every skeleton under `root` (each once, in skeleton order). */
export function rigBones(root: Object3D): Bone[] {
  const seen = new Set<Bone>();
  for (const mesh of skinnedMeshes(root)) for (const bone of mesh.skeleton.bones) seen.add(bone);
  return [...seen];
}

/** The skinned mesh with the most vertices (the "body" of an imported character), or null. */
export function mainSkinnedMesh(root: Object3D): SkinnedMesh | null {
  let best: SkinnedMesh | null = null;
  let count = -1;
  for (const mesh of skinnedMeshes(root)) {
    const n = mesh.geometry.getAttribute('position')?.count ?? 0;
    if (n > count) {
      best = mesh;
      count = n;
    }
  }
  return best;
}

/** Names and parents of the rig's bones (parents outside the rig count as none). */
export function rigBoneList(bones: readonly Bone[]): RigBone[] {
  const set = new Set(bones);
  return bones.map((b) => ({ name: b.name, parent: b.parent && set.has(b.parent as Bone) ? b.parent.name : null }));
}

/** Detects a humanoid rig on an imported model (null for static models and small rigs). */
export function detectModelHumanoid(root: Object3D): ImportedHumanoid | null {
  const bones = rigBones(root);
  if (!looksLikeCharacterRig(bones.length)) return null;
  const list = rigBoneList(bones);
  const names = list.map((b) => b.name);
  const result = detectHumanoid(list);
  return { rig: result.rig, score: result.score, map: cleanRoleMap(result.map, names), bones: names.slice(0, 1000), confirmed: result.auto };
}

const V = new Vector3();
const W = new Vector3();

/**
 * The yaw (radians) that turns the model to face +Z with its left on +X: measured from the left and right thighs
 * (else upper arms) at rest, 0 when unknown. `space` is the frame the result applies in.
 */
export function facingYaw(bones: readonly Bone[], map: Readonly<Record<string, string>>, space: Object3D): number {
  const find = (role: string): Bone | undefined => bones.find((b) => b.name === map[role]);
  const [l, r] = find('thigh_l') && find('thigh_r') ? [find('thigh_l'), find('thigh_r')] : [find('upperarm_l'), find('upperarm_r')];
  if (!l || !r) return 0;
  space.updateWorldMatrix(true, true);
  const inv = new Matrix4().copy(space.matrixWorld).invert();
  l.getWorldPosition(V).applyMatrix4(inv);
  r.getWorldPosition(W).applyMatrix4(inv);
  const dx = V.x - W.x;
  const dz = V.z - W.z;
  if (Math.hypot(dx, dz) < 1e-6) return 0;
  // Character left → +X: rotate by the angle that takes (dx, dz) onto (1, 0).
  return Math.atan2(dz, dx);
}

/** Height of the hips bone above the lowest point of the model (in `space` units), or null. */
export function hipHeight(root: Object3D, hips: Bone | undefined, space: Object3D): number | null {
  if (!hips) return null;
  space.updateWorldMatrix(true, true);
  const inv = new Matrix4().copy(space.matrixWorld).invert();
  const box = new Box3().setFromObject(root).applyMatrix4(inv);
  const y = hips.getWorldPosition(V).applyMatrix4(inv).y;
  return y - box.min.y;
}
