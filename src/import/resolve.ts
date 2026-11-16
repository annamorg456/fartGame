// Import planning (SPEC §12, B16): what a drop or a file pick contains, and how a model's references find the dropped
// files. Pure (unit-tested). A drop with models treats every other file as their companions (MTL, .bin, textures),
// so an OBJ with its MTL and texture folder, or a glTF with its .bin, imports as one prop. A drop without models
// imports its images (PNG, JPG, WebP) for use as textures. Everything else is reported as unsupported.
import type { ImportedModelFormat } from '../document/types.ts';

/** One picked or dropped file; `path` is its folder-relative path for folder drops ('chair/textures/wood.png'). */
export interface ImportFile {
  name: string;
  path: string;
  size: number;
  blob: Blob;
}

export interface ImportPlan {
  models: Array<{ file: ImportFile; format: ImportedModelFormat }>;
  images: ImportFile[];
  companions: ImportFile[];
  unsupported: ImportFile[];
}

/** SPEC §12: imports above this size get a warning (they still import). */
export const LARGE_IMPORT_BYTES = 200 * 1024 * 1024;

export const MODEL_ACCEPT = '.glb,.gltf,.fbx,.obj,.mtl,.bin';
/** The file picker of Library → Imported: models, their companions and images. */
export const IMAGE_AND_MODEL_ACCEPT = `${MODEL_ACCEPT},.png,.jpg,.jpeg,.webp,.tga,.bmp,.ktx2`;
const MODEL_EXTENSIONS: Readonly<Record<string, ImportedModelFormat>> = { glb: 'glb', gltf: 'gltf', fbx: 'fbx', obj: 'obj' };
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp']);
/** Files a model may reference (besides images): materials, buffers, other texture formats. */
const COMPANION_EXTENSIONS = new Set(['mtl', 'bin', 'tga', 'bmp', 'gif', 'ktx2', 'dds', 'tif', 'tiff']);

/** Lower-case extension without the dot ('' when there is none). */
export function extensionOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

export function modelFormatOf(name: string): ImportedModelFormat | null {
  return MODEL_EXTENSIONS[extensionOf(name)] ?? null;
}

export function isImageName(name: string): boolean {
  return IMAGE_EXTENSIONS.has(extensionOf(name));
}

/** Groups picked or dropped files into models, images, companions and unsupported files. */
export function planImport(files: readonly ImportFile[]): ImportPlan {
  const models: ImportPlan['models'] = [];
  const rest: ImportFile[] = [];
  for (const file of files) {
    const format = modelFormatOf(file.name);
    if (format) models.push({ file, format });
    else rest.push(file);
  }
  const plan: ImportPlan = { models, images: [], companions: [], unsupported: [] };
  for (const file of rest) {
    const ext = extensionOf(file.name);
    if (models.length > 0 && (IMAGE_EXTENSIONS.has(ext) || COMPANION_EXTENSIONS.has(ext))) plan.companions.push(file);
    else if (IMAGE_EXTENSIONS.has(ext)) plan.images.push(file);
    else plan.unsupported.push(file);
  }
  return plan;
}

/**
 * The file name a model reference points at: no query or fragment, no folders (either slash), URL-decoded, lower case.
 * 'textures%5CWood%20Oak.PNG?x=1' → 'wood oak.png'.
 */
export function referenceKey(ref: string): string {
  let clean = ref.split(/[?#]/)[0] ?? '';
  try {
    clean = decodeURIComponent(clean);
  } catch {
    // Not URI-encoded: keep as is.
  }
  return (clean.split(/[\\/]/).pop() ?? '').trim().toLowerCase();
}

/** Finds the dropped file a reference names: by full relative path first, then by file name (case-insensitive). */
export class NameIndex<T extends { name: string; path?: string }> {
  private readonly byName = new Map<string, T>();
  private readonly byPath = new Map<string, T>();

  constructor(files: readonly T[]) {
    for (const file of files) {
      const key = referenceKey(file.name);
      if (key && !this.byName.has(key)) this.byName.set(key, file);
      if (file.path) this.byPath.set(normalizePath(file.path), file);
    }
  }

  find(ref: string): T | undefined {
    const path = normalizePath(safeDecode(ref.split(/[?#]/)[0] ?? ''));
    for (const [key, file] of this.byPath) if (path && (key === path || key.endsWith(`/${path}`))) return file;
    return this.byName.get(referenceKey(ref));
  }
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.?\//, '').replace(/\/{2,}/g, '/').toLowerCase();
}

/** The material libraries an OBJ names (`mtllib a.mtl b.mtl`; names may contain spaces when only one is given). */
export function objMaterialLibraries(text: string): string[] {
  const libs: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*mtllib\s+(.+?)\s*$/.exec(line);
    if (!match?.[1]) continue;
    const value = match[1];
    // Several names are space separated; a single name with spaces is kept whole when it ends in .mtl.
    const parts = value.split(/\s+/);
    if (parts.length > 1 && parts.every((p) => p.toLowerCase().endsWith('.mtl'))) libs.push(...parts);
    else libs.push(value);
  }
  return [...new Set(libs)];
}

/** The MTL for an OBJ: the one it names, else one with the OBJ's base name, else the only MTL dropped. */
export function pickMaterialLibrary<T extends { name: string; path?: string }>(objName: string, libs: readonly string[], files: readonly T[]): T | undefined {
  const mtls = files.filter((f) => extensionOf(f.name) === 'mtl');
  const index = new NameIndex(mtls);
  for (const lib of libs) {
    const hit = index.find(lib);
    if (hit) return hit;
  }
  const stem = referenceKey(objName).replace(/\.obj$/, '');
  return mtls.find((m) => referenceKey(m.name).replace(/\.mtl$/, '') === stem) ?? (mtls.length === 1 ? mtls[0] : undefined);
}

/** External buffers a glTF JSON names (data: URIs are embedded). Throws a readable error for invalid JSON. */
export function gltfBufferUris(text: string): string[] {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('The .gltf file is not valid JSON.');
  }
  const buffers = (json as { buffers?: Array<{ uri?: unknown }> }).buffers ?? [];
  return buffers.map((b) => b.uri).filter((u): u is string => typeof u === 'string' && !u.startsWith('data:'));
}

/** A file name safe inside a project folder or zip (keeps the extension), unique among `taken` (case-insensitive). */
export function safePartName(name: string, taken: Set<string>): string {
  // eslint-disable-next-line no-control-regex -- control characters are exactly what must be removed
  let base = (name.split(/[\\/]/).pop() ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '').trim();
  if (base.length > 120) {
    const ext = extensionOf(base);
    base = `${base.slice(0, 100)}${ext ? `.${ext}` : ''}`;
  }
  if (!base) base = 'file';
  let candidate = base;
  for (let i = 2; taken.has(candidate.toLowerCase()); i++) {
    const dot = base.lastIndexOf('.');
    candidate = dot > 0 ? `${base.slice(0, dot)}_${i}${base.slice(dot)}` : `${base}_${i}`;
  }
  taken.add(candidate.toLowerCase());
  return candidate;
}

/** MIME type of a companion or model file by extension. */
export function mimeOf(name: string): string {
  const ext = extensionOf(name);
  const known: Record<string, string> = {
    glb: 'model/gltf-binary', gltf: 'model/gltf+json', fbx: 'application/octet-stream', obj: 'text/plain', mtl: 'text/plain',
    bin: 'application/octet-stream', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
    bmp: 'image/bmp', tga: 'image/x-tga', ktx2: 'image/ktx2', dds: 'image/vnd-ms.dds', tif: 'image/tiff', tiff: 'image/tiff',
  };
  return known[ext] ?? 'application/octet-stream';
}

/** A display name for a model: its file name without extension, underscores and dashes as spaces. */
export function displayName(fileName: string): string {
  const base = (fileName.split(/[\\/]/).pop() ?? fileName).replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return (base || 'Imported model').slice(0, 80);
}
