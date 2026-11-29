// Packs a baked GLB for the release build (E3C, EFFICIENCY_PLAN §4.1 and E3.1): the same meshes, clips and textures in
// far fewer bytes. The baked characters carry ten morph targets as plain floats, which meshopt alone barely shrinks;
// on a fixed grid (15 micrometres for positions) written as meshopt's EXPONENTIAL filter they shrink about 15 times and
// the loader still hands the game plain floats. Images that several GLBs hold (the skin of every one of his faces and
// bodies) become one file they all name. The baked files in public/game stay as the pipeline wrote them. Pure.
import { createHash } from 'node:crypto';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

interface MeshoptExt {
  buffer: number;
  byteOffset?: number;
  byteLength: number;
  byteStride: number;
  count: number;
  mode: 'ATTRIBUTES' | 'TRIANGLES' | 'INDICES';
  filter?: 'NONE' | 'OCTAHEDRAL' | 'QUATERNION' | 'EXPONENTIAL';
}

interface BufferView {
  buffer: number;
  byteOffset?: number;
  byteLength: number;
  byteStride?: number;
  target?: number;
  extensions?: { EXT_meshopt_compression?: MeshoptExt };
}

interface Accessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: string;
  name?: string;
  sparse?: { indices: { bufferView: number }; values: { bufferView: number } };
}

interface Image {
  bufferView?: number;
  mimeType?: string;
  uri?: string;
  name?: string;
}

export interface GltfJson {
  buffers?: Array<{ byteLength: number; uri?: string; extensions?: Record<string, unknown> }>;
  bufferViews?: BufferView[];
  accessors?: Accessor[];
  images?: Image[];
  meshes?: Array<{ primitives: Array<{ attributes: Record<string, number>; targets?: Array<Record<string, number>> }> }>;
  [key: string]: unknown;
}

const FLOAT = 5126;
const MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const EXT: Record<string, string> = { 'image/ktx2': 'ktx2', 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg' };
const PACKED = 'EXT_meshopt_compression';
/** Grid steps as powers of two by what an attribute holds (none: the view is left as it is). */
const STEP: ReadonlyArray<[RegExp, number]> = [[/^POSITION$/, -16], [/^TEXCOORD_/, -16], [/^NORMAL$/, -14], [/^WEIGHTS_/, -14], [/^COLOR_/, -12]];

const pad4 = (n: number): number => (n + 3) & ~3;

export function readGlb(bytes: Uint8Array): { json: GltfJson; bin: Uint8Array } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== MAGIC) throw new Error('not a GLB');
  const jsonLength = view.getUint32(12, true);
  if (view.getUint32(16, true) !== JSON_CHUNK) throw new Error('the first chunk is not JSON');
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength))) as GltfJson;
  const at = 20 + jsonLength;
  if (at + 8 > bytes.byteLength) return { json, bin: new Uint8Array(0) };
  return { json, bin: bytes.subarray(at + 8, at + 8 + view.getUint32(at, true)) };
}

export function writeGlb(json: GltfJson, bin: Uint8Array): Uint8Array {
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLength = pad4(text.length);
  const binLength = pad4(bin.length);
  const out = new Uint8Array(20 + jsonLength + (binLength ? 8 + binLength : 0));
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, out.length, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, JSON_CHUNK, true);
  out.fill(0x20, 20, 20 + jsonLength);
  out.set(text, 20);
  if (binLength) {
    view.setUint32(20 + jsonLength, binLength, true);
    view.setUint32(24 + jsonLength, BIN_CHUNK, true);
    out.set(bin, 28 + jsonLength);
  }
  return out;
}

const bytesOf = (v: { byteOffset?: number; byteLength: number }, bin: Uint8Array): Uint8Array => bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
const imageFile = (b: Uint8Array, mime: string): string => `${createHash('sha256').update(b).digest('hex').slice(0, 16)}.${EXT[mime]}`;

/** The images a GLB embeds: the file name in the shared folder (by content) and the bytes. */
export function imagesOf(bytes: Uint8Array): Array<{ file: string; bytes: Uint8Array }> {
  const { json, bin } = readGlb(bytes);
  return (json.images ?? []).filter((i) => i.bufferView !== undefined && EXT[i.mimeType ?? '']).map((i) => {
    const b = bytesOf(json.bufferViews![i.bufferView!]!, bin);
    return { file: imageFile(b, i.mimeType!), bytes: b };
  });
}

/** The grid step each bufferView may be rounded to (only views that hold nothing but such attributes). */
function stepsOf(json: GltfJson): Map<number, number> {
  const semantics = new Map<number, Set<string>>();
  const note = (accessor: number, name: string): void => {
    const set = semantics.get(accessor) ?? new Set<string>();
    set.add(name);
    semantics.set(accessor, set);
  };
  for (const m of json.meshes ?? []) {
    for (const p of m.primitives) {
      for (const [name, a] of Object.entries(p.attributes)) note(a, name);
      for (const t of p.targets ?? []) for (const [name, a] of Object.entries(t)) note(a, name);
    }
  }
  const out = new Map<number, number>();
  const barred = new Set<number>();
  (json.accessors ?? []).forEach((a, i) => {
    if (a.sparse) {
      barred.add(a.sparse.indices.bufferView);
      barred.add(a.sparse.values.bufferView);
    }
    if (a.bufferView === undefined) return;
    const steps = [...(semantics.get(i) ?? [])].map((n) => STEP.find(([re]) => re.test(n))?.[1]);
    if (a.componentType !== FLOAT || !steps.length || steps.some((s) => s === undefined)) barred.add(a.bufferView);
    else out.set(a.bufferView, Math.min(out.get(a.bufferView) ?? 0, ...(steps as number[])));
  });
  for (const v of barred) out.delete(v);
  return out;
}

/** Floats on the grid 2^step as meshopt EXPONENTIAL values (a 24-bit mantissa, the step as the exponent); null when one does not fit. */
export function toGrid(values: Float32Array, step: number): Int32Array | null {
  const out = new Int32Array(values.length);
  const scale = 2 ** -step;
  for (let i = 0; i < values.length; i++) {
    const m = Math.round(values[i]! * scale);
    if (!Number.isFinite(m) || Math.abs(m) > 0x7fffff) return null;
    out[i] = (step << 24) | (m & 0xffffff);
  }
  return out;
}

/** The vertex data of a view, unpacked, with its count and stride; null when it is not plain per-vertex data. */
function vertices(v: BufferView, bin: Uint8Array, accessors: Accessor[]): { raw: Uint8Array; count: number; stride: number } | null {
  const x = v.extensions?.EXT_meshopt_compression;
  if (x) {
    if (x.mode !== 'ATTRIBUTES' || (x.filter && x.filter !== 'NONE')) return null;
    const raw = new Uint8Array(x.count * x.byteStride);
    MeshoptDecoder.decodeGltfBuffer(raw, x.count, x.byteStride, bytesOf(x, bin), x.mode, 'NONE');
    return { raw, count: x.count, stride: x.byteStride };
  }
  const size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[accessors[0]?.type ?? ''];
  const stride = v.byteStride ?? (size ? size * 4 : 0);
  if (!stride || accessors.length !== 1 || v.byteLength % stride) return null;
  return { raw: bytesOf(v, bin).slice(), count: v.byteLength / stride, stride };
}

/**
 * The GLB packed: float vertex data on its grid, the images named in `shared` (by `imagesOf` file name) taken out and
 * named by `uri` instead. Everything else is copied as it is.
 */
export async function packGlb(bytes: Uint8Array, shared: ReadonlySet<string> = new Set(), uri: (file: string) => string = (f) => f): Promise<Uint8Array> {
  await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
  const { json, bin } = readGlb(bytes);
  const views = json.bufferViews ?? [];
  const steps = stepsOf(json);
  const gone = new Set<number>();
  for (const img of json.images ?? []) {
    if (img.bufferView === undefined || !EXT[img.mimeType ?? '']) continue;
    const file = imageFile(bytesOf(views[img.bufferView]!, bin), img.mimeType!);
    if (!shared.has(file)) continue;
    gone.add(img.bufferView);
    delete img.bufferView;
    img.uri = uri(file);
  }
  const chunks: Uint8Array[] = [];
  let at = 0;
  const put = (b: Uint8Array): number => {
    const offset = at;
    chunks.push(b);
    at += pad4(b.length);
    return offset;
  };
  const moved = new Map<number, number>();
  const kept: BufferView[] = [];
  let unpacked = 0;
  views.forEach((v, i) => {
    if (gone.has(i)) return;
    moved.set(i, kept.length);
    const next: BufferView = { ...v };
    const step = steps.get(i);
    const data = step === undefined ? null : vertices(v, bin, (json.accessors ?? []).filter((a) => a.bufferView === i));
    const grid = data && data.stride % 4 === 0 ? toGrid(new Float32Array(data.raw.buffer, 0, data.raw.byteLength / 4), step!) : null;
    const x = v.extensions?.EXT_meshopt_compression;
    let ext: MeshoptExt | null = x ? { ...x, buffer: 0 } : null;
    if (data && grid) {
      const packed = MeshoptEncoder.encodeGltfBuffer(new Uint8Array(grid.buffer), data.count, data.stride, 'ATTRIBUTES');
      next.byteLength = data.count * data.stride;
      ext = { buffer: 0, byteOffset: put(packed), byteLength: packed.length, byteStride: data.stride, count: data.count, mode: 'ATTRIBUTES', filter: 'EXPONENTIAL' };
    } else if (ext) ext.byteOffset = put(bytesOf(x!, bin));
    else next.byteOffset = put(bytesOf(v, bin));
    if (ext) {
      // The unpacked data's place in the fallback buffer (no bytes of its own: every loader of ours unpacks).
      next.buffer = 1;
      next.byteOffset = unpacked;
      next.extensions = { EXT_meshopt_compression: ext };
      unpacked += pad4(next.byteLength);
    }
    kept.push(next);
  });
  for (const img of json.images ?? []) if (img.bufferView !== undefined) img.bufferView = moved.get(img.bufferView)!;
  for (const a of json.accessors ?? []) {
    delete a.name;
    if (a.bufferView !== undefined) a.bufferView = moved.get(a.bufferView)!;
    if (a.sparse) {
      a.sparse.indices.bufferView = moved.get(a.sparse.indices.bufferView)!;
      a.sparse.values.bufferView = moved.get(a.sparse.values.bufferView)!;
    }
  }
  const out = new Uint8Array(at);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += pad4(c.length);
  }
  if (kept.length) json.bufferViews = kept;
  else delete json.bufferViews;
  json.buffers = [{ byteLength: at }, ...(unpacked ? [{ byteLength: unpacked, extensions: { [PACKED]: { fallback: true } } }] : [])];
  if (!at) delete json.buffers;
  if (unpacked) {
    for (const key of ['extensionsUsed', 'extensionsRequired']) {
      const list = (json[key] as string[] | undefined) ?? [];
      if (!list.includes(PACKED)) json[key] = [...list, PACKED];
    }
  }
  return writeGlb(json, out);
}
