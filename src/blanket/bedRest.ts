// Follow-up #44: what a body in a bed action rests on, measured on its skin as posed now (bedAdapt.ts `rest`). The
// torso capsules are rounder than a back (the abdomen and chest capsules reach 5–8 cm under it), so resting them on
// the mattress floated lying bodies 2–7 cm above it. Instead: the trunk's vertices (dominant skin weight on the pelvis,
// spine or clavicles: the back, the buttocks, a hip or shoulder on the side), one per rest-position cell of about
// 4.5 cm (measure.ts's cells), skinned and morphed on the CPU. The thighs are left out: sitting on the edge they slope
// down over it and the mattress gives under them, while the buttocks carry the body. A smooth back sampled that densely
// gives its low point within about 3 mm (bed scenes 04, 15, 57), at about 300 vertices, under half a millisecond a frame.
// three.js only, no React.
import { type BufferGeometry, Matrix4, type SkinnedMesh, Vector3 } from 'three';

type Vec3 = [number, number, number];

/** Bones whose skin a body rests on (built-in names, and the Hips/Spine/Chest of imported rigs; measure.ts TRUNK_BONE). */
export const REST_BONE = /(pelvis|hips|spine|chest|clavicle)/i;
/** Cell edge as a fraction of the mesh's largest extent (about 4.5 cm on a 1.8 m body; 3 cm cost twice as much). */
const CELL_FRACTION = 1 / 40;

const cache = new WeakMap<BufferGeometry, Int32Array>();

/** The largest extent of a geometry's rest positions. */
function extent(geometry: BufferGeometry): number {
  const position = geometry.getAttribute('position');
  let size = 0;
  for (let a = 0; a < 3 && position; a++) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < position.count; i++) {
      const x = position.getComponent(i, a);
      if (x < lo) lo = x;
      if (x > hi) hi = x;
    }
    size = Math.max(size, hi - lo);
  }
  return size;
}

/**
 * One vertex per rest-position cell among the vertices whose dominant bone matches REST_BONE, cached per geometry
 * (the bodies of a sex share theirs, and their bone names). `boneName` maps a skin index to its bone's name.
 */
export function restVertexIndices(geometry: BufferGeometry, boneName: (index: number) => string): Int32Array {
  const hit = cache.get(geometry);
  if (hit) return hit;
  const position = geometry.getAttribute('position');
  const skinIndex = geometry.getAttribute('skinIndex');
  const skinWeight = geometry.getAttribute('skinWeight');
  const out: number[] = [];
  if (position && skinIndex && skinWeight) {
    const cell = Math.max(1e-6, extent(geometry) * CELL_FRACTION);
    const rests = new Map<number, boolean>();
    const seen = new Set<string>();
    for (let i = 0; i < position.count; i++) {
      let bone = -1;
      let weight = 0;
      for (let k = 0; k < 4; k++) {
        const w = skinWeight.getComponent(i, k);
        if (w > weight) {
          weight = w;
          bone = skinIndex.getComponent(i, k);
        }
      }
      let rest = rests.get(bone);
      if (rest === undefined) {
        rest = REST_BONE.test(boneName(bone));
        rests.set(bone, rest);
      }
      if (!rest) continue;
      const key = `${Math.floor(position.getX(i) / cell)},${Math.floor(position.getY(i) / cell)},${Math.floor(position.getZ(i) / cell)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(i);
    }
  }
  const indices = Int32Array.from(out);
  cache.set(geometry, indices);
  return indices;
}

const toSpace = new Matrix4();
const v = new Vector3();

/**
 * The rest points of a posed, skinned body in another space: `worldToSpace` maps world to it (bed space: the bed's
 * inverse world matrix). The caller updates the body's world matrices first.
 */
export function bedRestPoints(mesh: SkinnedMesh, worldToSpace: Matrix4): Vec3[] {
  const bones = mesh.skeleton.bones;
  const indices = restVertexIndices(mesh.geometry, (i) => bones[i]?.name ?? '');
  toSpace.multiplyMatrices(worldToSpace, mesh.matrixWorld);
  return Array.from(indices, (i) => {
    mesh.getVertexPosition(i, v).applyMatrix4(toSpace);
    return [v.x, v.y, v.z] as Vec3;
  });
}
