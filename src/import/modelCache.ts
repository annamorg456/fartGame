// Imported models at runtime (SPEC §12, B16): the prop template of a model import, parsed once per import id from the
// project's stored files (memory, project folder or the autosave mirror) and shared by every prop that uses it, like
// the GLB cache (geometry and materials shared; each prop owns its node tree). A fresh import seeds the cache with
// the template it already built. Parts missing from storage load as missing references (grey). Browser only.
// PERF11 (SPEC §45.11): a template no prop draws and the document no longer names (the import was removed) is
// evicted like the other caches (assets/eviction.ts).
import type { Object3D } from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { disposeResources, registerEvictable, resourceBytes, resourcesOf, touchEvictable, usesAny } from '../assets/eviction.ts';
import { trackLoad } from '../assets/loadTracker.ts';
import type { ImportedFile } from '../document/types.ts';
import { projectAssets } from '../persistence/projectAssets.ts';
import { normalizeModel } from './normalize.ts';

const cache = new Map<string, Promise<Object3D>>();

/** Stores the template a fresh import built (no second parse). */
export function seedImportedModel(id: string, root: Object3D): void {
  const entry = Promise.resolve(root);
  cache.set(id, entry);
  evictable(id, entry, root);
}

function evictable(id: string, entry: Promise<Object3D>, root: Object3D): void {
  registerEvictable({
    key: `import:${id}`,
    kind: 'import',
    ids: [id],
    inUse: (use) => usesAny(use, resourcesOf(root)),
    bytes: () => resourceBytes(resourcesOf(root)),
    evict: () => {
      if (cache.get(id) === entry) cache.delete(id);
      disposeResources(resourcesOf(root));
    },
  });
}

async function load(file: ImportedFile): Promise<Object3D> {
  const info = file.model;
  if (!info) throw new Error(`${file.name} is not a model`);
  const main = await projectAssets.load(file);
  if (!main) throw new Error(`The file of "${file.name}" is missing from the project`);
  const parts = await Promise.all(info.parts.map(async (part) => {
    const bytes = await projectAssets.loadPath(part.path);
    if (!bytes) return null;
    const base = part.name.split(/[\\/]/).pop() ?? part.name;
    return { name: base, path: part.name, data: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: part.mime }) };
  }));
  const { parseModel } = await import('./loaders.ts');
  const parsed = await parseModel({
    name: file.name, format: info.format, data: new Blob([main as Uint8Array<ArrayBuffer>], { type: file.mime }),
    parts: parts.filter((p): p is NonNullable<typeof p> => p !== null),
  });
  return normalizeModel(parsed.object, file.name).root;
}

/** The shared template of a model import (parsed on first use; a failed load is retried next time). */
export function loadImportedModel(file: ImportedFile): Promise<Object3D> {
  let entry = cache.get(file.id);
  if (!entry) {
    const pending = trackLoad(load(file));
    pending.then((root) => {
      if (cache.get(file.id) === pending) evictable(file.id, pending, root);
    }, () => cache.delete(file.id));
    cache.set(file.id, pending);
    entry = pending;
  } else {
    touchEvictable(`import:${file.id}`);
  }
  return entry;
}

/** A new node tree for one prop, sharing geometry and materials with the template. */
export async function instantiateImported(file: ImportedFile): Promise<Object3D> {
  const template = await loadImportedModel(file);
  const root = cloneSkinned(template);
  root.traverse((node) => {
    if ('isMesh' in node && node.isMesh) {
      node.castShadow = true;
      node.receiveShadow = true;
    }
  });
  return root;
}
