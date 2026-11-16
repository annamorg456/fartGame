// Geometry reads for the hair motion (HAIR1, SPEC §42): attribute arrays of a skinned mesh (optionally in its bind
// space) and the skull of a body (head joint plus the top of the head-skinned vertices, cached per body geometry).
// three.js only, no React.
import { type SkinnedMesh, Vector3 } from 'three';
import { type Skull, skullFrom } from './chains.ts';

const V = new Vector3();
const skullCache = new WeakMap<object, Skull>();

/** An attribute as a flat array (positions with `bind`: through the mesh's bind matrix), or null when missing. */
export function readArray(mesh: SkinnedMesh, name: string, bind = false): Float32Array | null {
  const attr = mesh.geometry.getAttribute(name);
  if (!attr) return null;
  const out = new Float32Array(attr.count * attr.itemSize);
  for (let i = 0; i < attr.count; i++) {
    if (bind) {
      V.fromBufferAttribute(attr, i).applyMatrix4(mesh.bindMatrix);
      out.set([V.x, V.y, V.z], i * 3);
    } else {
      for (let c = 0; c < attr.itemSize; c++) out[i * attr.itemSize + c] = attr.getComponent(i, c);
    }
  }
  return out;
}

/** The skull in the body's bind space: the head joint and the vertices skinned ≥ 80 % to the head bone. */
export function bodySkull(body: SkinnedMesh, head: number, joint: Vector3): Skull {
  const geometry = body.geometry;
  const cached = skullCache.get(geometry);
  if (cached) return cached;
  const position = geometry.getAttribute('position');
  const skinIndex = geometry.getAttribute('skinIndex');
  const skinWeight = geometry.getAttribute('skinWeight');
  let top = joint.y + 0.2;
  const heads: Array<[number, number]> = [];
  if (position && skinIndex && skinWeight) {
    top = joint.y;
    for (let i = 0; i < position.count; i++) {
      let w = 0;
      for (let c = 0; c < 4; c++) if (skinIndex.getComponent(i, c) === head) w += skinWeight.getComponent(i, c);
      if (w < 0.8) continue;
      V.fromBufferAttribute(position, i).applyMatrix4(body.bindMatrix);
      heads.push([V.y, V.z]);
      if (V.y > top) top = V.y;
    }
  }
  const mid = joint.y + 0.55 * Math.max(0.12, top - joint.y);
  const upper = heads.filter(([y]) => y > mid).map(([, z]) => z).sort((a, b) => a - b);
  const z = upper.length ? upper[Math.floor(upper.length / 2)]! : joint.z;
  const skull = skullFrom([joint.x, joint.y, joint.z], top, z);
  skullCache.set(geometry, skull);
  return skull;
}
