// Turns a parsed model into a prop template (SPEC §12, B16): lights and cameras inside the file are dropped (lighting
// comes from the scene), materials become editable standard materials (materials.ts), every mesh casts and receives
// shadows, and the model is moved so its pivot is the bottom centre of its bounds (it stands on the floor at y = 0).
// Deterministic: the same files always give the same template, so a reopened project looks the same.
import { Box3, type BufferGeometry, Group, type Mesh, type Object3D, Vector3 } from 'three';
import type { ImportedMaterialInfo, Vec3 } from '../document/types.ts';
import { ImportError } from './errors.ts';
import { convertMaterials } from './materials.ts';

export interface NormalizedModel {
  root: Group;
  size: Vec3;
  triangles: number;
  materials: ImportedMaterialInfo[];
}

function isMesh(object: Object3D): object is Mesh {
  return (object as Mesh).isMesh === true;
}

function triangleCount(geometry: BufferGeometry): number {
  const count = geometry.index ? geometry.index.count : (geometry.getAttribute('position')?.count ?? 0);
  return Math.floor(count / 3);
}

const round = (v: number): number => Math.round(v * 10000) / 10000;

export function normalizeModel(object: Object3D, name: string): NormalizedModel {
  const strip: Object3D[] = [];
  object.traverse((node) => {
    if ((node as { isLight?: boolean }).isLight || (node as { isCamera?: boolean }).isCamera) strip.push(node);
  });
  for (const node of strip) node.removeFromParent();

  let triangles = 0;
  let meshes = 0;
  object.traverse((node) => {
    if (!isMesh(node)) return;
    meshes++;
    triangles += triangleCount(node.geometry);
    node.castShadow = true;
    node.receiveShadow = true;
    // Skinned imports stay in their bind pose; their bounds must not cull them away.
    node.frustumCulled = !(node as { isSkinnedMesh?: boolean }).isSkinnedMesh;
  });
  if (meshes === 0 || triangles === 0) throw new ImportError(`"${name}" contains no meshes to show.`);

  const materials = convertMaterials(object);

  object.updateMatrixWorld(true);
  const box = new Box3().setFromObject(object);
  if (box.isEmpty() || ![box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z].every(Number.isFinite)) {
    throw new ImportError(`"${name}" has no usable geometry (its bounds are empty or invalid).`);
  }
  const size = box.getSize(new Vector3());
  const center = box.getCenter(new Vector3());
  // Pivot at the bottom centre: the prop stands on the floor where it is placed.
  object.position.sub(new Vector3(center.x, box.min.y, center.z));
  const root = new Group();
  root.name = name;
  root.add(object);
  // B17: animations of a rigged model (clones copy the list).
  root.animations = object.animations.filter((clip) => clip.duration > 0 && clip.tracks.length > 0);
  root.updateMatrixWorld(true);
  return { root, size: [round(size.x), round(size.y), round(size.z)], triangles, materials };
}
