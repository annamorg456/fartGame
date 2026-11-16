// GPU byte estimates of geometries and textures (B18 perf HUD; PERF11 cache sizes, SPEC §45.11). WebGL does not
// report memory, so these follow what three.js uploads: vertex attributes and the index as buffers, morph targets
// as one texture (not as buffers; its size comes from the packer when one is registered, else three's dense layout),
// plus data other modules keep per geometry (SMOOTH1 tables). Textures are RGBA8 with a third more for mipmaps
// unless compressed or typed-array data. No React.
import { type BufferAttribute, type BufferGeometry, CompressedTexture, type Texture } from 'three';

type AnyAttribute = Pick<BufferAttribute, 'array'>;

let morphBytesOf: ((geometry: BufferGeometry) => number | null) | null = null;
const extras = new Set<(geometry: BufferGeometry) => number>();

/** The morph packer reports the real size of a geometry's morph texture (null before its first draw). */
export function setMorphBytesSource(source: (geometry: BufferGeometry) => number | null): void {
  morphBytesOf = source;
}

/** Other per-geometry GPU data (SMOOTH1 tables). */
export function addGeometryBytes(source: (geometry: BufferGeometry) => number): void {
  extras.add(source);
}

export function attributeBytes(attribute: AnyAttribute | undefined | null): number {
  return attribute?.array ? (attribute.array as ArrayLike<number> & { byteLength?: number }).byteLength ?? 0 : 0;
}

/** three's dense morph texture: one RGBA32F texel per vertex and data kind, per target (row padding ignored). */
export function denseMorphTextureBytes(geometry: BufferGeometry): number {
  const m = geometry.morphAttributes;
  const count = (m.position ?? m.normal ?? m.color ?? []).length;
  if (count === 0) return 0;
  const stride = m.color !== undefined ? 3 : m.normal !== undefined ? 2 : 1;
  return (geometry.getAttribute('position')?.count ?? 0) * stride * 16 * count;
}

/** Bytes of one geometry on the GPU: buffers, index, morph texture and registered extras. */
export function geometryBytes(geometry: BufferGeometry): number {
  let bytes = attributeBytes(geometry.index);
  for (const attribute of Object.values(geometry.attributes)) bytes += attributeBytes(attribute as AnyAttribute);
  bytes += morphBytesOf?.(geometry) ?? denseMorphTextureBytes(geometry);
  for (const extra of extras) bytes += extra(geometry);
  return bytes;
}

/** Bytes of one texture on the GPU (RGBA8 with mipmaps unless compressed or a typed-array data texture). */
export function textureBytes(texture: Texture): number {
  if (texture instanceof CompressedTexture) {
    let bytes = 0;
    for (const mip of texture.mipmaps ?? []) bytes += (mip as { data?: { byteLength: number } }).data?.byteLength ?? 0;
    return bytes;
  }
  const image = texture.image as { width?: number; height?: number; depth?: number; data?: { byteLength: number } | null } | null;
  if (!image) return 0;
  if (image.data && typeof image.data.byteLength === 'number') return image.data.byteLength;
  const width = image.width ?? 0;
  const height = image.height ?? 0;
  const base = width * height * 4 * Math.max(1, image.depth ?? 1);
  return texture.generateMipmaps ? Math.round(base * 4 / 3) : base;
}
