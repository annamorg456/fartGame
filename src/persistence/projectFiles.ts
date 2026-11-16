// A project as a set of files (SPEC §14): `project.json` plus imported files (P3: sounds; B16: models, textures).
// The folder save and the zip export write the same layout.
import { parseProject, serializeProject } from '../document/serialize.ts';
import type { SceneDoc } from '../document/types.ts';

export const PROJECT_FILE = 'project.json';

/** Relative path ('assets/textures/ab12.png') → bytes. */
export type ProjectFiles = Map<string, Uint8Array>;

/** `project.json` plus the given asset files (P3: imported sounds; paths are checked). */
export function packProject(doc: SceneDoc, now?: string, assets?: ProjectFiles): ProjectFiles {
  const files: ProjectFiles = new Map([[PROJECT_FILE, new TextEncoder().encode(serializeProject(doc, now))]]);
  for (const [path, bytes] of assets ?? []) {
    safeRelativePath(path);
    if (path !== PROJECT_FILE) files.set(path, bytes);
  }
  return files;
}

export function unpackProject(files: ProjectFiles): SceneDoc {
  const bytes = files.get(PROJECT_FILE);
  if (!bytes) throw new Error(`This is not a Scene Studio project: ${PROJECT_FILE} is missing.`);
  return parseProject(new TextDecoder().decode(bytes));
}

/** Rejects absolute paths, `..` segments and backslashes before anything touches a folder or a zip. */
export function safeRelativePath(path: string): string[] {
  const parts = path.split('/');
  if (path.startsWith('/') || path.includes('\\') || parts.some((p) => p === '' || p === '.' || p === '..')) {
    throw new Error(`Unsafe path in project: ${path}`);
  }
  return parts;
}

/** File-system-safe project name for downloads and folder suggestions. */
export function fileSafeName(name: string): string {
  // eslint-disable-next-line no-control-regex -- control characters are exactly what must be removed
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return cleaned || 'Untitled scene';
}
