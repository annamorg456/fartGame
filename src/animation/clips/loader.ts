// Loads one clip GLB per (clip, sex) into a three.js AnimationClip, cached by URL (shared by every character of a
// sex; each character clones it, because the pelvis track is rewritten per body).
import type { AnimationClip } from 'three';
import { loadGlb } from '../../assets/glbCache.ts';
import type { AssetEntry } from '../../assets/manifest.ts';
import type { Sex } from './catalog.ts';

export interface ClipAssetSource {
  get(id: string): AssetEntry | undefined;
  url(entry: AssetEntry, variant?: string): string;
  /** ANQ1: every manifest entry (the asset registry's), to find a clip's variants (clips/variation.ts). */
  readonly entries?: readonly AssetEntry[];
}

const cache = new Map<string, Promise<AnimationClip>>();

/** B17: ids of an imported model's own animations ('importclip.<hash>.<index>'), retargeted onto our skeleton. */
export const EMBEDDED_CLIP_PREFIX = 'importclip.';

type EmbeddedLoader = (clipId: string, sex: Sex) => Promise<AnimationClip>;
let embedded: EmbeddedLoader | null = null;

/** B17: the app installs the loader of embedded clips (it caches them per mapping itself). */
export function setEmbeddedClipLoader(load: EmbeddedLoader | null): void {
  embedded = load;
}

export function loadClip(source: ClipAssetSource, clipId: string, sex: Sex): Promise<AnimationClip> {
  if (clipId.startsWith(EMBEDDED_CLIP_PREFIX)) {
    return embedded ? embedded(clipId, sex) : Promise.reject(new Error(`Clip ${clipId} needs its imported model`));
  }
  const entry = source.get(clipId);
  if (!entry || entry.type !== 'clip' || !entry.files[sex]) return Promise.reject(new Error(`Clip ${clipId} is not installed for ${sex}`));
  const url = source.url(entry, sex);
  let pending = cache.get(url);
  if (!pending) {
    pending = loadGlb(url).then((gltf) => {
      const clip = gltf.animations[0];
      if (!clip) throw new Error(`Clip ${clipId} has no animation`);
      clip.name = clipId;
      return clip;
    });
    pending.catch(() => cache.delete(url));
    cache.set(url, pending);
  }
  return pending;
}
