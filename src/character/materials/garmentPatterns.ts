// Pattern masks for garment looks (SPEC §6.5): manifest textures `texture.pattern_<id>` (kind `pattern`, made by the
// pipeline's textures stage), loaded once and shared by every garment material.
import { loadTexture } from '../../assets/textureCache.ts';
import type { BodyAssetSource } from '../body/bodyAsset.ts';
import type { WeaveLoader, WeaveTextures } from './fabricDetail.ts';
import type { PatternLoader, PatternTexture } from './garmentMaterial.ts';

const cache = new Map<string, Promise<PatternTexture | null>>();

export function patternLoader(source: BodyAssetSource): PatternLoader {
  return (pattern) => {
    const entry = source.get(`texture.pattern_${pattern}`);
    if (!entry?.files.mask) return Promise.resolve(null);
    const url = source.url(entry, 'mask');
    let pending = cache.get(url);
    if (!pending) {
      pending = loadTexture(url, false).then((mask) => ({ mask, tileM: entry.texture?.sizeM[0] ?? 0.1 }));
      pending.catch(() => cache.delete(url));
      cache.set(url, pending);
    }
    return pending;
  };
}

const weaveCache = new Map<string, Promise<WeaveTextures | null>>();

/** CLOTH1: weave maps (manifest `texture.weave_<id>`, made by the `fabric-maps` stage), shared by every garment. */
export function weaveLoader(source: BodyAssetSource): WeaveLoader {
  return (weave) => {
    const entry = source.get(`texture.weave_${weave}`);
    if (!entry?.files.normal || !entry.files.roughness) return Promise.resolve(null);
    const key = source.url(entry, 'normal');
    let pending = weaveCache.get(key);
    if (!pending) {
      pending = Promise.all([loadTexture(key, false), loadTexture(source.url(entry, 'roughness'), false)])
        .then(([normal, roughness]) => ({ normal, roughness, tileM: entry.texture?.sizeM[0] ?? 0.01 }));
      pending.catch(() => weaveCache.delete(key));
      weaveCache.set(key, pending);
    }
    return pending;
  };
}
