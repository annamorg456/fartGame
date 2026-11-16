// Packed morph targets (PERF11, SPEC §45.11). three.js stores every morph target densely: one RGBA32F texel per vertex
// and data kind (position, normal, color) per target, rows wrapped at the largest texture size (82.6 MB per body sex).
// Most targets move a small part of the mesh (a face slider, an elbow corrective) and the correctives have no normal
// deltas at all. This layout keeps the same Float32 values but only the 32-vertex blocks that are not all zero:
//   texel 0          (blocks per channel, 0, 0, 0)
//   texels 1..       the block table, 4 entries per texel: entry (target × stride + kind) × blocks + block is the
//                    first data texel of that block, or −1 when the block is all zero
//   then             the data runs, one texel per vertex of a stored block
// The vertex shader (morphTextures.ts) reads the table and then the texel, so the morphed result is the same float
// math as three's dense layout (a zero block returns the zero three would have stored). Pure, no three.js.

export const MORPH_BLOCK_SHIFT = 5;
export const MORPH_BLOCK = 1 << MORPH_BLOCK_SHIFT;
/** Width of the packed texture (rows wrap here; layers are added when the rows run out; small sets use fewer). */
export const MORPH_TEX_WIDTH = 4096;

/** Writes the texel of vertex `v` (x, y, z, w) to `out` at `offset`. */
export type MorphChannel = (v: number, out: Float32Array, offset: number) => void;

export interface MorphPackInput {
  vertexCount: number;
  /** Texels per vertex: three's MORPHTARGETS_TEXTURE_STRIDE (1 position, 2 with normals, 3 with colors). */
  stride: number;
  targets: number;
  /** The reader of one target's data kind (0 position, 1 normal, 2 color), or null when it is absent (all zero). */
  channel(target: number, kind: number): MorphChannel | null;
  maxTextureSize: number;
}

export interface PackedMorphs {
  data: Float32Array;
  width: number;
  height: number;
  depth: number;
  /** Texels in use (header, table and data). */
  texels: number;
  /** Blocks per channel. */
  blocks: number;
  /** Stored blocks (all channels). */
  stored: number;
  /** Bytes of the dense three.js layout for the same targets (for the HUD and the log). */
  denseBytes: number;
}

/** Bytes of three's dense layout: `count × stride` texels per target, rows padded to the largest texture size. */
export function denseMorphBytes(vertexCount: number, stride: number, targets: number, maxTextureSize: number): number {
  let width = vertexCount * stride;
  let height = 1;
  if (width > maxTextureSize) {
    height = Math.ceil(width / maxTextureSize);
    width = maxTextureSize;
  }
  return width * height * 4 * 4 * targets;
}

/**
 * Packs the targets step by step: each step reads one channel (target × kind). `packMorphs` drains it at once; the
 * staged path (morphTextures.ts) spreads the steps over several tasks so a garment swap never stalls a frame.
 */
export function* packMorphSteps(input: MorphPackInput): Generator<void, PackedMorphs, void> {
  const { vertexCount: n, stride, targets } = input;
  const blocks = Math.ceil(n / MORPH_BLOCK);
  const entries = targets * stride * blocks;
  const tableTexels = Math.ceil(entries / 4);
  const table = new Float32Array(tableTexels * 4).fill(-1);
  const head = 1 + tableTexels;
  const scratch = new Float32Array(n * 4);
  let data = new Float32Array(Math.max(MORPH_BLOCK * 4, Math.ceil(n * 4 * stride * targets / 8)));
  let used = 0; // data texels
  let stored = 0;
  for (let t = 0; t < targets; t++) {
    for (let kind = 0; kind < stride; kind++) {
      const read = input.channel(t, kind);
      if (!read) continue;
      scratch.fill(0);
      for (let v = 0; v < n; v++) read(v, scratch, v * 4);
      for (let b = 0; b < blocks; b++) {
        const from = b * MORPH_BLOCK * 4;
        const to = Math.min(n, (b + 1) * MORPH_BLOCK) * 4;
        let any = false;
        for (let k = from; k < to; k++) {
          if (scratch[k] !== 0) {
            any = true;
            break;
          }
        }
        if (!any) continue;
        const length = to - from;
        if ((used * 4) + length > data.length) {
          const grown = new Float32Array(Math.max(data.length * 2, (used * 4) + length));
          grown.set(data.subarray(0, used * 4));
          data = grown;
        }
        data.set(scratch.subarray(from, to), used * 4);
        table[(t * stride + kind) * blocks + b] = head + used;
        used += length / 4;
        stored++;
      }
      yield;
    }
  }
  const texels = head + used;
  const width = Math.max(1, Math.min(MORPH_TEX_WIDTH, input.maxTextureSize, texels));
  const height = Math.min(input.maxTextureSize, Math.ceil(texels / width));
  const depth = Math.ceil(texels / (width * height));
  const out = new Float32Array(width * height * depth * 4);
  out[0] = blocks;
  out.set(table, 4);
  out.set(data.subarray(0, used * 4), head * 4);
  return {
    data: out, width, height, depth, texels, blocks, stored,
    denseBytes: denseMorphBytes(n, stride, targets, input.maxTextureSize),
  };
}

export function packMorphs(input: MorphPackInput): PackedMorphs {
  const steps = packMorphSteps(input);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/** What the vertex shader reads for (vertex, target, kind): the reference the GLSL getMorph() follows. */
export function readPacked(packed: PackedMorphs, stride: number, vertex: number, target: number, kind: number): [number, number, number, number] {
  const texel = (i: number): number => i * 4;
  const blocks = packed.data[0]!;
  const entry = (target * stride + kind) * blocks + (vertex >> MORPH_BLOCK_SHIFT);
  const start = packed.data[texel(1 + (entry >> 2)) + (entry & 3)]!;
  if (start < 0) return [0, 0, 0, 0];
  const at = texel(start + (vertex & (MORPH_BLOCK - 1)));
  return [packed.data[at]!, packed.data[at + 1]!, packed.data[at + 2]!, packed.data[at + 3]!];
}
