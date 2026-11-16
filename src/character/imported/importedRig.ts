// Assembly of an imported humanoid (SPEC §12, B17): the model in character space (auto-scaled, turned to face +Z
// with its left on +X), its bones and role map, and the hidden ss-humanoid-v1 proxy skeleton our pose runtime drives.
// Shared by the character runtime and the retargeting of the model's own animations. three.js only, no React.
import { type Bone, Group, type Mesh, type Object3D, type Skeleton, SkinnedMesh, Vector3 } from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import type { ImportedFile } from '../../document/types.ts';
import { cleanRoleMap, type RoleMap } from '../../import/humanoid/roles.ts';
import { facingYaw, hipHeight, mainSkinnedMesh, rigBones, skinnedMeshes } from '../../import/humanoid/rig.ts';
import type { BodyAsset } from '../body/bodyAsset.ts';

export interface ImportedRig {
  /** Character space (Y up, +Z forward); the runtime root's only child. */
  stage: Group;
  /** The model, auto-scaled and turned to face +Z. */
  modelGroup: Group;
  model: Object3D;
  bones: Bone[];
  /** The skinned mesh with the most vertices. */
  body: SkinnedMesh;
  meshes: SkinnedMesh[];
  /** Role → bone, cleaned against the rig. */
  map: RoleMap;
  /** Hips height above the model's lowest point, in stage units (m). */
  hipsHeight: number;
  /** Standing height (m). */
  height: number;
}

export function assembleImportedRig(model: Object3D, file: ImportedFile): ImportedRig {
  const info = file.model;
  if (!info) throw new Error(`${file.name} is not a model`);
  const stage = new Group();
  stage.name = 'imported-stage';
  const modelGroup = new Group();
  modelGroup.name = 'imported-model';
  modelGroup.add(model);
  modelGroup.scale.setScalar(info.autoScale);
  stage.add(modelGroup);
  const bones = rigBones(model);
  const body = mainSkinnedMesh(model);
  if (!body) throw new Error(`"${file.name}" has no skinned mesh`);
  const map = cleanRoleMap(info.humanoid?.map ?? {}, bones.map((b) => b.name));
  modelGroup.rotation.y = facingYaw(bones, map, stage);
  stage.updateMatrixWorld(true);
  const height = info.size[1] * info.autoScale;
  const hips = bones.find((b) => b.name === map.pelvis);
  const measured = hipHeight(model, hips, stage);
  const hipsHeight = measured !== null && measured > height * 0.2 ? measured : height * 0.53;
  return { stage, modelGroup, model, bones, body, meshes: skinnedMeshes(model), map, hipsHeight, height };
}

export interface SsProxy {
  /** Holds the proxy rig; scaled so its hips match the imported hips. */
  group: Group;
  rig: Object3D;
  skeleton: Skeleton;
  /** Pelvis height of the rest pose (m, unscaled). */
  hipsHeight: number;
}

/** A bones-only copy of our body rig (no meshes are drawn): the skeleton the pose runtime animates. */
export function createSsProxy(asset: BodyAsset): SsProxy {
  const rig = cloneSkinned(asset.body.scene);
  const found: { skeleton?: Skeleton } = {};
  const meshes: Mesh[] = [];
  rig.traverse((node) => {
    if (node instanceof SkinnedMesh && node.name === 'body') found.skeleton = node.skeleton;
    if ((node as Mesh).isMesh) meshes.push(node as Mesh);
  });
  const skeleton = found.skeleton;
  if (!skeleton) throw new Error('Body skeleton missing');
  for (const mesh of meshes) mesh.removeFromParent();
  const group = new Group();
  group.name = 'ss-proxy';
  group.add(rig);
  group.updateMatrixWorld(true);
  const pelvis = skeleton.getBoneByName('pelvis');
  const y = pelvis ? pelvis.getWorldPosition(new Vector3()).y : 0.95;
  return { group, rig, skeleton, hipsHeight: y > 0.1 ? y : 0.95 };
}

/** Morph names that open the mouth on common rigs (ours, ARKit, VRoid, VRChat visemes). */
const MOUTH_MORPHS = ['mouth_open', 'mouthOpen', 'jawOpen', 'Fcl_MTH_A', 'vrc.v_aa', 'MouthOpen', 'A', 'aa'];

/** The meshes and morph indices that open the mouth (empty = talking falls back to a head bob, SPEC §31.4). */
export function mouthMorphs(meshes: readonly SkinnedMesh[]): Array<{ mesh: SkinnedMesh; index: number }> {
  const out: Array<{ mesh: SkinnedMesh; index: number }> = [];
  for (const mesh of meshes) {
    const dict = mesh.morphTargetDictionary;
    if (!dict || !mesh.morphTargetInfluences) continue;
    const name = MOUTH_MORPHS.find((n) => dict[n] !== undefined);
    if (name) out.push({ mesh, index: dict[name]! });
  }
  return out;
}
