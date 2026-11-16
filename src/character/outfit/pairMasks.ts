// Pair masks (SPEC §6.3 step 5, §6.4): an outer layer hides the parts of the inner mesh it covers, with the same
// vertex-shader culling as the body mask. The pipeline gives inner meshes a bitmask attribute: `_pairmask` on tops and
// full-body items (bit k = outerwear piece k covers this vertex) and `_hatmask` on hair (bit k = hat k covers it or
// the hair pokes through it). A triangle may be culled only when all three of its vertices carry the bit, so its own
// mask is the AND of its vertices' masks; vertices are split per triangle (maskSplit.ts) so the shader can cull whole
// triangles. The split geometry is cached per source geometry and shared by every character.
import { linkDerivedGeometry } from '../../assets/eviction.ts';
import type { BufferGeometry, Material } from 'three';
import type { GarmentSlotInfo } from '../../assets/manifest.ts';
import { addShaderPatch, replaceOnce } from '../materials/shaderPatch.ts';
import { splitByTriangleCell } from './maskSplit.ts';

export const PAIR_ATTRIBUTE = '_pairmask';
export const HAT_ATTRIBUTE = '_hatmask';

/** Per-triangle AND of the vertices' bitmasks. */
export function triangleMasks(index: ArrayLike<number>, vertexMasks: ArrayLike<number>): Uint32Array {
  const out = new Uint32Array(Math.floor(index.length / 3));
  for (let t = 0; t < out.length; t++) {
    const a = Math.round(vertexMasks[index[t * 3]!] ?? 0);
    const b = Math.round(vertexMasks[index[t * 3 + 1]!] ?? 0);
    const c = Math.round(vertexMasks[index[t * 3 + 2]!] ?? 0);
    out[t] = (a & b & c) >>> 0;
  }
  return out;
}

const splits = new WeakMap<BufferGeometry, BufferGeometry>();

/**
 * The geometry with a per-triangle `maskCell` attribute holding the triangle's pair-mask bits, or the geometry itself
 * when it has no `attribute` (nothing to cull). Cached: every character wearing the garment shares the split.
 */
export function pairMaskedGeometry(geometry: BufferGeometry, attribute: string): BufferGeometry {
  const masks = geometry.getAttribute(attribute);
  const index = geometry.getIndex();
  if (!masks || !index) return geometry;
  let split = splits.get(geometry);
  if (!split) {
    const perVertex = Array.from({ length: masks.count }, (_, i) => masks.getX(i));
    split = splitByTriangleCell(geometry, attribute, triangleMasks(index.array, perVertex));
    splits.set(geometry, split);
    // PERF11: the split is used and evicted with its cached source geometry.
    linkDerivedGeometry(geometry, split);
  }
  return split;
}

/** Whether a mesh geometry carries split pair masks (the cull patch needs the `maskCell` attribute). */
export const hasPairMasks = (geometry: BufferGeometry): boolean => geometry.getAttribute('maskCell') !== undefined;

/**
 * Culls triangles whose mask shares a bit with `bits.value` (the worn outer layers). The uniform object is kept by
 * the caller, so changing the worn outer layers is a uniform write.
 */
export function patchPairCull(material: Material, bits: { value: number }): void {
  addShaderPatch(material, 'ss-pair-cull', (shader) => {
    shader.uniforms.ssHideBits = bits;
    shader.vertexShader = `attribute float maskCell;\nuniform int ssHideBits;\n${replaceOnce(
      shader.vertexShader,
      '#include <project_vertex>',
      `#include <project_vertex>
	if ( ( int( maskCell + 0.5 ) & ssHideBits ) != 0 ) {
		gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 ); // outside the clip volume: the whole triangle is culled
	}`,
      'pair mask',
    )}`;
  }, { hidesCell: (cell) => (Math.round(cell) & bits.value) !== 0 });
}

/** Bits of the worn outerwear in the inner garments' `_pairmask` (OR of their `pairBit`). */
export function outerBits(worn: readonly (GarmentSlotInfo | undefined)[]): number {
  let bits = 0;
  for (const slot of worn) if (slot?.category === 'outer' && slot.pairBit) bits |= slot.pairBit;
  return bits;
}

/** Bits of the worn hats in the hair `_hatmask` (OR of the `hatBit` of items that hide the top of the hair). */
export function hatBits(worn: readonly (GarmentSlotInfo | undefined)[]): number {
  let bits = 0;
  for (const slot of worn) if (slot?.hidesHairTop && slot.hatBit) bits |= slot.hatBit;
  return bits;
}
