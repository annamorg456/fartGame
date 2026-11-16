// Contact shading maps (CLOTH3, SPEC §40.6): per outfit, the darkening next to hems (outfit/hemDistance.ts) is
// computed per vertex once and rasterized into a small UV-space map: on the skin in the body's UV layout (unique, no
// overlapping islands), on an inner garment in its own UVs (an island that shares UVs with another gets the same
// darkening there: Left in BATCHES). A map is shared by every character with the same sex and worn hems (bind space
// is shared), reference counted and disposed with its last user. The shaders sample it (skin.ts `ssHemShadow`,
// fabricDetail.ts `ssOverlapMap`) and darken the diffuse light (direct partly, indirect fully) and the indirect
// specular: occlusion only, smooth and bounded (SPEC §34.7). Map texels are 0–255 for a darkening of 0–1.
import { ClampToEdgeWrapping, DataTexture, LinearFilter, NoColorSpace, RedFormat, type Texture, UnsignedByteType } from 'three';

/** Texels per side of a contact map. */
export const CONTACT_MAP_SIZE = 512;

/**
 * Rasterizes per-vertex values (0–1) over the triangles in UV space into a `size`² map (rows = v), keeping the max where
 * triangles overlap; triangles whose values are all ~0 are skipped; texels next to written ones take their max for
 * `pad` rounds (island borders filter cleanly). Pure.
 */
export function rasterizeUv(uv: ArrayLike<number>, index: ArrayLike<number> | null, values: ArrayLike<number>, size = CONTACT_MAP_SIZE, pad = 2): Uint8Array {
  const out = new Uint8Array(size * size);
  const written = new Uint8Array(size * size);
  const count = index ? index.length : Math.floor(values.length);
  const at = (k: number): number => (index ? index[k]! : k);
  for (let t = 0; t + 2 < count; t += 3) {
    const i0 = at(t), i1 = at(t + 1), i2 = at(t + 2);
    const v0 = values[i0] ?? 0, v1 = values[i1] ?? 0, v2 = values[i2] ?? 0;
    if (v0 < 0.002 && v1 < 0.002 && v2 < 0.002) continue;
    const x0 = uv[i0 * 2]! * size, y0 = uv[i0 * 2 + 1]! * size;
    const x1 = uv[i1 * 2]! * size, y1 = uv[i1 * 2 + 1]! * size;
    const x2 = uv[i2 * 2]! * size, y2 = uv[i2 * 2 + 1]! * size;
    const det = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    const put = (x: number, y: number, v: number): void => {
      if (x < 0 || y < 0 || x >= size || y >= size) return;
      const k = y * size + x;
      const q = Math.round(Math.min(1, Math.max(0, v)) * 255);
      if (q > out[k]!) out[k] = q;
      written[k] = 1;
    };
    const lx = Math.max(0, Math.floor(Math.min(x0, x1, x2))), hx = Math.min(size - 1, Math.ceil(Math.max(x0, x1, x2)));
    const ly = Math.max(0, Math.floor(Math.min(y0, y1, y2))), hy = Math.min(size - 1, Math.ceil(Math.max(y0, y1, y2)));
    if (Math.abs(det) < 1e-9) {
      // Degenerate: its centroid texel only.
      put(Math.floor((x0 + x1 + x2) / 3), Math.floor((y0 + y1 + y2) / 3), (v0 + v1 + v2) / 3);
      continue;
    }
    let any = false;
    for (let y = ly; y <= hy; y++) {
      for (let x = lx; x <= hx; x++) {
        const px = x + 0.5, py = y + 0.5;
        const w1 = ((px - x0) * (y2 - y0) - (x2 - x0) * (py - y0)) / det;
        const w2 = ((x1 - x0) * (py - y0) - (px - x0) * (y1 - y0)) / det;
        const w0 = 1 - w1 - w2;
        if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
        put(x, y, w0 * v0 + w1 * v1 + w2 * v2);
        any = true;
      }
    }
    // Triangles smaller than a texel still leave their mark.
    if (!any) put(Math.floor((x0 + x1 + x2) / 3), Math.floor((y0 + y1 + y2) / 3), (v0 + v1 + v2) / 3);
  }
  for (let round = 0; round < pad; round++) {
    const grow: Array<[number, number]> = [];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const k = y * size + x;
        if (written[k]) continue;
        let best = -1;
        if (x > 0 && written[k - 1]) best = Math.max(best, out[k - 1]!);
        if (x < size - 1 && written[k + 1]) best = Math.max(best, out[k + 1]!);
        if (y > 0 && written[k - size]) best = Math.max(best, out[k - size]!);
        if (y < size - 1 && written[k + size]) best = Math.max(best, out[k + size]!);
        if (best >= 0) grow.push([k, best]);
      }
    }
    for (const [k, v] of grow) {
      out[k] = v;
      written[k] = 1;
    }
  }
  return out;
}

interface Entry {
  texture: DataTexture;
  users: number;
}

const cache = new Map<string, Entry>();

/** Wraps map data as a linear-filtered single-channel texture. */
export function contactTexture(data: Uint8Array, size = CONTACT_MAP_SIZE): DataTexture {
  const texture = new DataTexture(data, size, size, RedFormat, UnsignedByteType);
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = NoColorSpace;
  texture.flipY = false;
  texture.needsUpdate = true;
  return texture;
}

/** Takes a reference to the map `key`, building it on first use (`build` returns null = nothing to darken). */
export function acquireContactMap(key: string, build: () => Uint8Array | null): Texture | null {
  const hit = cache.get(key);
  if (hit) {
    hit.users++;
    return hit.texture;
  }
  const data = build();
  if (!data) return null;
  const texture = contactTexture(data);
  cache.set(key, { texture, users: 1 });
  return texture;
}

/** Drops one reference; the map is disposed when nobody uses it. */
export function releaseContactMap(texture: Texture): void {
  for (const [key, entry] of cache) {
    if (entry.texture !== texture) continue;
    if (--entry.users <= 0) {
      cache.delete(key);
      texture.dispose();
    }
    return;
  }
}

/** Contact maps alive (dev HUD / tests). */
export const contactMapCount = (): number => cache.size;

/** How strongly a hem darkens the skin next to it / a garment worn under it (the map's 0–1 scale). */
export const SKIN_CONTACT_STRENGTH = 0.55;
export const OVERLAP_STRENGTH = 0.5;
