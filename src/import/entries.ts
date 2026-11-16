// Imported models as asset entries (SPEC §12, B16): the registry answers `get('imported.<hash>')` with an entry built
// from the document's import record, so everything that reads a prop's asset (Properties materials, floor snap,
// attachments, the Outliner) treats an imported prop like a shipped one. Each material is a recolorable slot whose
// default is its original color. Pure (unit-tested).
import type { AssetEntry } from '../assets/manifest.ts';
import type { ImportedFile } from '../document/types.ts';
import { displayName } from './resolve.ts';

export const IMPORTED_TAG = 'imported';

/** The asset entry of a model import, or null for other imports. */
export function importedAssetEntry(file: ImportedFile): AssetEntry | null {
  const model = file.kind === 'model' ? file.model : undefined;
  if (!model) return null;
  const partBytes = model.parts.reduce((n, p) => n + p.bytes, 0);
  return {
    id: file.id,
    type: 'prop',
    name: displayName(file.name),
    tags: [IMPORTED_TAG, model.format],
    files: { default: file.path },
    thumbnail: null,
    license: { spdx: 'self', source: 'Imported by you' },
    stats: { triangles: model.triangles, bytes: file.bytes + partBytes },
    dimensions: model.size,
    materials: model.materials.map((m) => ({ slot: m.name, label: m.name, targets: [m.name], default: m.color })),
    category: IMPORTED_TAG,
  };
}

export function isImportedAsset(asset: AssetEntry | undefined): boolean {
  return asset?.tags.includes(IMPORTED_TAG) ?? false;
}

/** B17: clip ids of a model's own animations (`importclip.<hash>.<index>`, src/character/imported/embeddedClips.ts). */
export function importedClipId(importId: string, index: number): string {
  return `importclip.${importId.replace(/^imported\./, '')}.${index}`;
}

/**
 * B17 (SPEC §12): clip entries for a model's own animations, so the Pose tab ("From this model"), the clip rows and
 * the timeline read their names and lengths like library clips. Not listed by `ofType('clip')`.
 */
export function importedClipEntries(file: ImportedFile): AssetEntry[] {
  const model = file.kind === 'model' ? file.model : undefined;
  if (!model?.animations?.length || !model.humanoid) return [];
  return model.animations.map((anim, i) => ({
    id: importedClipId(file.id, i),
    type: 'clip' as const,
    name: anim.name,
    tags: [IMPORTED_TAG, 'embedded', file.id],
    files: { female: file.path, male: file.path },
    thumbnail: null,
    license: { spdx: 'self', source: 'Imported by you' },
    stats: { triangles: 0, bytes: 0 },
    clip: {
      kind: 'loop' as const, duration: Math.max(1 / 30, anim.duration), order: 100_000 + i, posture: 'stand' as const, layerHint: 'base' as const,
      compatibleBases: [], markers: [],
    },
  }));
}
