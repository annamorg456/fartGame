// GLB cache keyed by URL (SPEC §4.7). Every instance of an asset shares its geometry and materials; an
// instance gets its own Object3D tree from `instantiate`. PERF11 (SPEC §45.11): meshopt data decodes in two workers
// (off the main thread), and garment and hair files register for eviction (eviction.ts): once no character wears
// them and the document does not name them, they leave the GPU and the cache, and load again when needed.
import type { Object3D } from 'three';
import { type GLTF, GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import {
  disposeResources, evictableEntry, type EvictableKind, registerEvictable, resourceBytes, resourcesOf, touchEvictable, usesAny,
} from './eviction.ts';
import { trackLoad } from './loadTracker.ts';

if (typeof Worker !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
  try {
    MeshoptDecoder.useWorkers(2);
  } catch (error: unknown) {
    console.warn('Meshopt workers unavailable; decoding on the main thread', error);
  }
}

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const cache = new Map<string, Promise<GLTF>>();
const loaded = new Set<string>();

/** Who loads a file that may be evicted: the kind and the manifest id the document uses for it. */
export interface GlbOwner {
  kind: Extract<EvictableKind, 'garment' | 'hair'>;
  id: string;
}

export function loadGlb(url: string, owner?: GlbOwner): Promise<GLTF> {
  let entry = cache.get(url);
  if (!entry) {
    entry = trackLoad(loader.loadAsync(url));
    // A failed load must not poison the cache: the next request retries.
    entry.then(() => loaded.add(url), () => cache.delete(url));
    cache.set(url, entry);
  } else {
    touchEvictable(url);
  }
  if (owner) {
    const pending = entry;
    pending.then((gltf) => evictable(url, pending, gltf, owner), () => undefined);
  }
  return entry;
}

function evictable(url: string, entry: Promise<GLTF>, gltf: GLTF, owner: GlbOwner): void {
  const known = evictableEntry(url);
  if (known) {
    if (!known.ids.includes(owner.id)) known.ids.push(owner.id);
    return;
  }
  if (cache.get(url) !== entry) return; // evicted meanwhile
  registerEvictable({
    key: url,
    kind: owner.kind,
    ids: [owner.id],
    inUse: (use) => usesAny(use, resourcesOf(gltf.scene)),
    bytes: () => resourceBytes(resourcesOf(gltf.scene)),
    evict: () => {
      if (cache.get(url) === entry) cache.delete(url);
      loaded.delete(url);
      disposeResources(resourcesOf(gltf.scene));
    },
  });
}

/** True once the GLB at `url` has finished loading (the UI shows a spinner on slots that are still loading). */
export const isGlbLoaded = (url: string): boolean => loaded.has(url);

/** A new scene graph that shares geometry and materials with the cached asset. */
export async function instantiate(url: string): Promise<Object3D> {
  const gltf = await loadGlb(url);
  const root = gltf.scene.clone(true);
  root.traverse((node) => {
    if ('isMesh' in node && node.isMesh) {
      node.castShadow = true;
      node.receiveShadow = true;
    }
  });
  return root;
}
