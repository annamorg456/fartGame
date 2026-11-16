// Character bounds (PERF2 shadow passes, PERF4 every pass; SPEC §45.2, §45.4). Character meshes are created with
// frustumCulled off (skinned bounds do not follow the animation, the smooth views read their positions from textures).
// Their bounds are a sphere around the character's posed bones, padded so flesh, garments, hair and hats lie inside
// it, converted into each mesh's space. The meshes are found once per outfit (the child-count stamp changes when
// meshes come and go) and remembered as character meshes even while a culling pass has turned their culling on.
// React-free apart from the registries it reads.
import { type Bone, type InstancedMesh, Matrix4, type Mesh, type Object3D, type SkinnedMesh, Sphere, Vector3 } from 'three';
import type { CharacterRuntime } from '../../character/CharacterBuilder.ts';
import { BONE_BOUNDS_PADDING, boundsOfPoints } from '../shadows/bounds.ts';

export type Bounded = (SkinnedMesh | InstancedMesh) & { boundingSphere: Sphere | null };

export interface CharacterParts {
  bones: Bone[];
  meshes: Bounded[];
  /** Child count of every visited group when the lists were built (outfit changes add or remove meshes). */
  stamp: number;
}

const parts = new WeakMap<Object3D, CharacterParts>();
/** Meshes seen unculled once: character meshes for good (a culling pass turns their culling on for a while). */
const characterMeshes = new WeakSet<Object3D>();

function stampOf(root: Object3D): number {
  let n = 0;
  root.traverse((o) => {
    n += o.children.length + 1;
  });
  return n;
}

/** The character's bones and its unculled skinned and smooth meshes (cached per outfit). */
export function characterParts(runtime: CharacterRuntime): CharacterParts {
  const root = runtime.root;
  const stamp = stampOf(root);
  const known = parts.get(root);
  if (known && known.stamp === stamp) return known;
  const next: CharacterParts = { bones: [], meshes: [], stamp };
  root.traverse((o) => {
    if ((o as Bone).isBone) next.bones.push(o as Bone);
    else if ((o as Mesh).isMesh && 'boundingSphere' in o && (!o.frustumCulled || characterMeshes.has(o))) {
      characterMeshes.add(o);
      next.meshes.push(o as Bounded);
    }
  });
  parts.set(root, next);
  return next;
}

const points: Vector3[] = [];

/** The world sphere around the posed bones (padded); empty when the character has no bones. */
export function characterSphere(bones: readonly Bone[], into: Sphere): Sphere {
  while (points.length < bones.length) points.push(new Vector3());
  for (let i = 0; i < bones.length; i++) points[i]!.setFromMatrixPosition(bones[i]!.matrixWorld);
  return boundsOfPoints(points, bones.length, BONE_BOUNDS_PADDING, into);
}

const inverse = new Matrix4();
const local = new WeakMap<Object3D, Sphere>();

/** The mesh's own bounds object set to `world` in its space (one Sphere per mesh, reused). */
export function localSphere(mesh: Bounded, world: Sphere): Sphere {
  let sphere = local.get(mesh);
  if (!sphere) local.set(mesh, (sphere = new Sphere()));
  return sphere.copy(world).applyMatrix4(inverse.copy(mesh.matrixWorld).invert());
}
