// Packed morph targets: the shared state and the ahead-of-time packing (PERF11, SPEC §45.11). Kept apart from
// morphTextures.ts (the three.js hook and shader chunk) so the body asset and the staged swaps can pack ahead without
// pulling three's WebGL renderer into the boot bundle. Type-only three.js imports; no React.
import type { BufferAttribute, BufferGeometry, InterleavedBufferAttribute } from 'three';
import { type MorphChannel, type PackedMorphs, packMorphSteps } from './morphPack.ts';

type MorphAttribute = BufferAttribute | InterleavedBufferAttribute;

/** Live packed textures (HUD): bytes on the GPU and what three's dense layout would have used. */
export const morphTextureStats = { textures: 0, bytes: 0, denseBytes: 0, builtSync: 0, builtStaged: 0 };
/** GPU bytes of each geometry's packed texture (set by morphTextures.ts at the first draw). */
export const bytesOf = new WeakMap<BufferGeometry, number>();
/** Packings done ahead of the first draw (consumed by the hook). */
export const prepared = new WeakMap<BufferGeometry, { count: number; vertices: number; packed: PackedMorphs }>();
/**
 * `installed`: the three.js patch is present and the packed layout is in use (morphTextures.ts sets it).
 * `maxTextureSize`: assumed until a renderer reports its limit (every WebGL2 GPU the app supports has at least 4096).
 */
export const packing = { installed: false, maxTextureSize: 4096 };

/** True when the three.js patch is present and the packed layout is in use. */
export const morphPackingActive = (): boolean => packing.installed;

/** GPU bytes of a geometry's morph texture (packed when active), or null before its first draw. */
export const morphTextureBytes = (geometry: BufferGeometry): number | null => bytesOf.get(geometry) ?? null;

/** three's MORPHTARGETS_TEXTURE_STRIDE for a geometry (an empty list still counts, as in WebGLPrograms). */
function strideOf(geometry: BufferGeometry): number {
  const m = geometry.morphAttributes;
  if (m.color !== undefined) return 3;
  if (m.normal !== undefined) return 2;
  return m.position !== undefined ? 1 : 0;
}

/** Reads like three's `Vector4.fromBufferAttribute` (getX/Y/Z/W), with a fast path for plain Float32 xyz data. */
function reader(attribute: MorphAttribute | undefined, color: boolean): MorphChannel | null {
  if (!attribute) return null;
  const plain = !(attribute as InterleavedBufferAttribute).isInterleavedBufferAttribute && !attribute.normalized
    && attribute.itemSize === 3 && attribute.array instanceof Float32Array;
  const count = attribute.count;
  if (plain && !color) {
    const array = attribute.array as Float32Array;
    return (v, out, o) => {
      if (v >= count) return;
      out[o] = array[v * 3]!;
      out[o + 1] = array[v * 3 + 1]!;
      out[o + 2] = array[v * 3 + 2]!;
      out[o + 3] = 0;
    };
  }
  const four = attribute.itemSize === 4;
  return (v, out, o) => {
    if (v >= count) return;
    out[o] = attribute.getX(v);
    out[o + 1] = attribute.getY(v);
    out[o + 2] = attribute.getZ(v);
    out[o + 3] = color ? (four ? attribute.getW(v) : 1) : 0;
  };
}

export function steps(geometry: BufferGeometry, count: number, maxTextureSize: number): Generator<void, PackedMorphs, void> {
  const m = geometry.morphAttributes;
  const lists = [m.position ?? [], m.normal ?? [], m.color ?? []] as MorphAttribute[][];
  return packMorphSteps({
    vertexCount: geometry.getAttribute('position').count,
    stride: strideOf(geometry),
    targets: count,
    channel: (target, kind) => reader(lists[kind]?.[target], kind === 2),
    maxTextureSize,
  });
}

export const morphCount = (geometry: BufferGeometry): number => {
  const m = geometry.morphAttributes;
  return (m.position ?? m.normal ?? m.color ?? []).length;
};

const now = (): number => performance.now();
const yieldTask = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
/** Time per task while packing ahead (the rest of the frame stays free). */
const STEP_BUDGET_MS = 6;

/**
 * Packs a geometry's morph targets ahead of its first draw, a few channels per task (the staged swaps call it before
 * compiling). Does nothing when the packing is off, the geometry has no morphs or it was drawn already.
 */
export async function prepareMorphs(geometry: BufferGeometry): Promise<void> {
  if (!packing.installed || bytesOf.has(geometry)) return;
  const count = morphCount(geometry);
  if (count === 0) return;
  const vertices = geometry.getAttribute('position').count;
  const existing = prepared.get(geometry);
  if (existing && existing.count === count && existing.vertices === vertices) return;
  const run = steps(geometry, count, packing.maxTextureSize);
  let started = now();
  for (;;) {
    const step = run.next();
    if (step.done) {
      // A draw that happened meanwhile built its own texture; the prepared copy would only waste memory.
      if (!bytesOf.has(geometry) && morphCount(geometry) === count) prepared.set(geometry, { count, vertices, packed: step.value });
      return;
    }
    if (now() - started > STEP_BUDGET_MS) {
      await yieldTask();
      started = now();
    }
  }
}
