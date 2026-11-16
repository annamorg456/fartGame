// Bytes of the files imported into the open project (SPEC §14, P3: sounds). The document only records them
// (`SceneDoc.imports`); the bytes live here while the project is open, go into the project folder or zip on save
// (`assets/imported/<hash>/<name>`), come back from it on open, and are mirrored to IndexedDB so an autosaved
// session restores with its sounds. Content-addressed: one copy per path. V1: an audio file used as a voice line also
// has its loudness envelope here (`assets/voice/<hash>.env`, named by `ImportedFile.envelope`), saved alongside it.
// B16: an imported model's parts (MTL, .bin, textures) live next to it (`ImportedFile.model.parts`) and travel with it.
import type { ImportedFile, SceneDoc } from '../document/types.ts';
import { idbGet, idbSet } from './idb.ts';
import type { ProjectFiles } from './projectFiles.ts';

const bytesByPath = new Map<string, Uint8Array>();

/** Every project path an import owns: its file, a voice envelope and bands (QR5), a model's parts (B16). */
export function importPaths(file: ImportedFile): string[] {
  return [file.path, ...(file.envelope ? [file.envelope.path] : []), ...(file.bands ? [file.bands.path] : []), ...(file.model?.parts.map((p) => p.path) ?? [])];
}

export const projectAssets = {
  get(path: string): Uint8Array | undefined {
    return bytesByPath.get(path);
  },

  /** Stores the bytes of an imported file (and mirrors them for autosave restore). */
  put(file: ImportedFile, bytes: Uint8Array): void {
    bytesByPath.set(file.path, bytes);
    void idbSet(file.path, bytes, 'assets');
  },

  /** V1: stores bytes under a project path (voice envelopes), mirrored for autosave restore. */
  putPath(path: string, bytes: Uint8Array): void {
    bytesByPath.set(path, bytes);
    void idbSet(path, bytes, 'assets');
  },

  /** V1: bytes of a project path, from memory or the autosave mirror. */
  async loadPath(path: string): Promise<Uint8Array | undefined> {
    const hit = bytesByPath.get(path);
    if (hit) return hit;
    const stored = await idbGet<Uint8Array>(path, 'assets');
    if (stored) bytesByPath.set(path, stored);
    return stored;
  },

  /** The bytes of a file, from memory or the autosave mirror. */
  async load(file: ImportedFile): Promise<Uint8Array | undefined> {
    const hit = bytesByPath.get(file.path);
    if (hit) return hit;
    const stored = await idbGet<Uint8Array>(file.path, 'assets');
    if (stored) bytesByPath.set(file.path, stored);
    return stored;
  },

  /** The files of every import of `doc` whose bytes are here (for save and zip export). */
  filesFor(doc: SceneDoc): ProjectFiles {
    const files: ProjectFiles = new Map();
    for (const file of Object.values(doc.imports ?? {})) {
      for (const path of importPaths(file)) {
        const bytes = bytesByPath.get(path);
        if (bytes) files.set(path, bytes);
      }
    }
    return files;
  },

  /** Takes the imported files of a just-opened project (folder or zip); other paths are ignored. */
  adopt(doc: SceneDoc, files: ProjectFiles): void {
    for (const file of Object.values(doc.imports ?? {})) {
      for (const path of importPaths(file)) {
        const bytes = files.get(path);
        if (bytes) bytesByPath.set(path, bytes);
      }
    }
  },

  /** B16: stores the bytes of a model's files (the model and its parts) by project path. */
  putAll(files: ReadonlyMap<string, Uint8Array>): void {
    for (const [path, bytes] of files) {
      bytesByPath.set(path, bytes);
      void idbSet(path, bytes, 'assets');
    }
  },

  /** Imports of `doc` whose bytes are not loaded (shown as missing). */
  missing(doc: SceneDoc): ImportedFile[] {
    return Object.values(doc.imports ?? {}).filter((f) => !bytesByPath.has(f.path));
  },
};
