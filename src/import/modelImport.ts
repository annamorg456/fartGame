// Importing one model (SPEC §12, B16): parse it with the files dropped alongside, normalize it into a prop template,
// hash it (SHA-256 of the model and the parts it uses, so the same import is stored once) and describe it as an
// `ImportedFile` (kind 'model'): the original files go to `assets/imported/<hash>/` (the model and its MTL, .bin and
// textures side by side under their original names), parsing happens again whenever the project loads. Browser only.
import { sha256Hex } from '../audio/decode.ts';
import type { ImportedFile, ImportedModelFormat, ImportedPart } from '../document/types.ts';
import { autoScaleFor, humanoidScaleFor } from './autoscale.ts';
import { detectModelHumanoid } from './humanoid/rig.ts';
import { normalizeModel, type NormalizedModel } from './normalize.ts';
import { type ImportFile, mimeOf, safePartName } from './resolve.ts';

/** Prop asset ids of imported models: 'imported.<first 16 hex digits of the hash>'. */
export const IMPORTED_PREFIX = 'imported.';

export const isImportedAssetId = (assetId: string): boolean => assetId.startsWith(IMPORTED_PREFIX);

export interface ModelImport {
  file: ImportedFile;
  /** Project path → bytes (the model and its parts). */
  bytes: Map<string, Uint8Array>;
  template: NormalizedModel;
}

async function bytesOf(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

function concat(chunks: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** Parses, normalizes and describes one model. Throws an ImportError for broken or unsupported files. */
export async function importModel(main: ImportFile, format: ImportedModelFormat, companions: readonly ImportFile[], options: { autoScale: boolean }): Promise<ModelImport> {
  // The loaders are a chunk of their own, loaded on the first import (SPEC §15).
  const { parseModel } = await import('./loaders.ts');
  const parsed = await parseModel({
    name: main.name, format, data: main.blob, parts: companions.map((c) => ({ name: c.name, path: c.path, data: c.blob })),
  });
  const template = normalizeModel(parsed.object, main.name);
  const used = companions.filter((c) => parsed.used.includes(c.name));
  const mainBytes = await bytesOf(main.blob);
  const partBytes = await Promise.all(used.map((c) => bytesOf(c.blob)));
  const encoder = new TextEncoder();
  const hash = await sha256Hex(concat([mainBytes, ...used.flatMap((c, i) => [encoder.encode(`\n${c.name}\n`), partBytes[i]!])]));
  const short = hash.slice(0, 16);
  const folder = `assets/imported/${short}`;
  const taken = new Set<string>();
  const mainName = safePartName(main.name, taken);
  const bytes = new Map<string, Uint8Array>([[`${folder}/${mainName}`, mainBytes]]);
  const parts: ImportedPart[] = used.map((c, i) => {
    const path = `${folder}/${safePartName(c.name, taken)}`;
    const data = partBytes[i]!;
    bytes.set(path, data);
    // The name keeps the folder-relative path of a folder drop ('textures/wood.png'): references resolve by it on load.
    return { name: (c.path || c.name).slice(-260), path, bytes: data.byteLength, mime: c.blob.type || mimeOf(c.name) };
  });
  // B17: rigged humanoids become characters (auto-scaled to a person's height); their own animations are listed.
  const humanoid = detectModelHumanoid(template.root);
  const animations = template.root.animations.map((clip, i) => ({ name: (clip.name || `Animation ${i + 1}`).slice(0, 260), duration: clip.duration }));
  const autoScale = !options.autoScale ? 1 : humanoid ? humanoidScaleFor(template.size) : autoScaleFor(template.size, main.name, format);
  const file: ImportedFile = {
    id: `${IMPORTED_PREFIX}${short}`, kind: 'model', name: (main.name.split(/[\\/]/).pop() ?? main.name).slice(0, 260) || 'model',
    mime: mimeOf(main.name), path: `${folder}/${mainName}`, bytes: mainBytes.byteLength, duration: 0, pinned: true,
    model: {
      format, parts, missing: parsed.missing.slice(0, 500), materials: template.materials, size: template.size, triangles: template.triangles,
      autoScale,
      ...(humanoid ? { humanoid } : {}),
      ...(animations.length ? { animations: animations.slice(0, 200) } : {}),
    },
  };
  return { file, bytes, template };
}
