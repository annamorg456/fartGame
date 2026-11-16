// Texture cache keyed by URL (SPEC §4.7). Surface textures tile in meters: every mesh that uses them has UVs in
// meters, so one shared texture with repeat = 1 / tile size works everywhere. PERF11 (SPEC §45.11): images decode off
// the main thread (imageDecode.ts) and every file registers for eviction (eviction.ts): a texture no drawn material
// samples (clones share its source) and no document names is disposed with its surface clones after a while.
import { NoColorSpace, RepeatWrapping, SRGBColorSpace, type Texture } from 'three';
import type { AssetEntry } from './manifest.ts';
import { evictableEntry, registerEvictable, touchEvictable } from './eviction.ts';
import { textureBytes } from './gpuBytes.ts';
import { loadImageTexture } from './imageDecode.ts';
import { trackLoad } from './loadTracker.ts';
import { assetUrl } from './registry.ts';

const cache = new Map<string, Promise<Texture>>();
/** Surface asset ids built on each cached file (their clones go with it). */
const surfaceUsers = new Map<string, Set<string>>();

const keyOf = (url: string, color: boolean): string => `${url}|${color ? 'srgb' : 'linear'}`;

export function loadTexture(url: string, color: boolean): Promise<Texture> {
  const key = keyOf(url, color);
  let entry = cache.get(key);
  if (!entry) {
    const pending = trackLoad(loadImageTexture(url, true)).then((texture) => {
      texture.colorSpace = color ? SRGBColorSpace : NoColorSpace;
      texture.wrapS = RepeatWrapping;
      texture.wrapT = RepeatWrapping;
      texture.anisotropy = 8;
      if (cache.get(key) === pending) evictable(key, texture);
      return texture;
    });
    entry = pending;
    entry.catch(() => cache.delete(key));
    cache.set(key, entry);
  } else {
    touchEvictable(key);
  }
  return entry;
}

function evictable(key: string, texture: Texture): void {
  registerEvictable({
    key,
    kind: 'texture',
    ids: [],
    inUse: (use) => use.sources.has(texture.source),
    bytes: () => textureBytes(texture),
    evict: () => {
      cache.delete(key);
      texture.dispose();
      for (const id of surfaceUsers.get(key) ?? []) {
        const surface = surfaces.get(id);
        surfaces.delete(id);
        void surface?.then((s) => [s.map, s.normalMap, s.roughnessMap].forEach((t) => t?.dispose()), () => undefined);
      }
      surfaceUsers.delete(key);
    },
  });
}

export interface SurfaceTextures {
  map: Texture;
  normalMap: Texture | null;
  roughnessMap: Texture | null;
}

const surfaces = new Map<string, Promise<SurfaceTextures>>();

/** The color/normal/roughness set of a texture asset, repeating once per tile size in meters. */
export function loadSurfaceTextures(entry: AssetEntry): Promise<SurfaceTextures> {
  let pending = surfaces.get(entry.id);
  if (!pending) {
    const [sx, sy] = entry.texture?.sizeM ?? [1, 1];
    const load = async (rel: string | undefined, color: boolean): Promise<Texture | null> => {
      if (!rel) return null;
      const url = assetUrl(rel);
      // Each asset gets its own Texture objects (repeat differs per asset even when files are shared).
      const texture = (await loadTexture(url, color)).clone();
      const key = keyOf(url, color);
      const users = surfaceUsers.get(key) ?? new Set<string>();
      users.add(entry.id);
      surfaceUsers.set(key, users);
      const known = evictableEntry(key);
      if (known && !known.ids.includes(entry.id)) known.ids.push(entry.id);
      texture.repeat.set(1 / sx, 1 / sy);
      texture.needsUpdate = true;
      return texture;
    };
    pending = Promise.all([load(entry.files.color, true), load(entry.files.normal, false), load(entry.files.roughness, false)])
      .then(([map, normalMap, roughnessMap]) => {
        if (!map) throw new Error(`Texture ${entry.id} has no color map`);
        return { map, normalMap, roughnessMap };
      });
    pending.catch(() => surfaces.delete(entry.id));
    surfaces.set(entry.id, pending);
  } else {
    for (const rel of [entry.files.color, entry.files.normal, entry.files.roughness]) {
      if (rel) touchEvictable(keyOf(assetUrl(rel), rel === entry.files.color));
    }
  }
  return pending;
}
