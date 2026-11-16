// Imported images used by garment looks (SWIM1, SPEC §40.3): which `SceneDoc.imports` ids the outfits reference, and
// dropping image imports nothing uses any more (their bytes stay cached, so undo restores them). Audio imports are
// pruned by the audio commands (timeline/audio.ts `pruneImports`), which keep the imports listed by `keptImports`.
// B16 (SPEC §12): images on props, room surfaces and model materials, models used by props, and every import pinned
// to Library → Imported stay too.
import type { Draft } from 'immer';
import { underlayerImages } from '../../character/outfit/underlayerLook.ts';
import type { ImportedFile, SceneDoc } from '../types.ts';
import { plain } from './timeline/keys.ts';

/** Import ids referenced by any character's garment looks (and SWIM2 underlayer looks). */
export function referencedLookImages(doc: Draft<SceneDoc> | SceneDoc): Set<string> {
  const used = new Set<string>();
  for (const entity of Object.values(doc.entities)) {
    if (entity.kind !== 'character') continue;
    for (const item of entity.outfit.items) if (item.look?.image) used.add(item.look.image.importId);
    // SWIM3: the stashed clothes keep their images for Back to clothes.
    for (const item of entity.outfitStash?.items ?? []) if (item.look?.image) used.add(item.look.image.importId);
    // SWIM2: the underlayer looks.
    for (const importId of underlayerImages(entity.underlayer)) used.add(importId);
  }
  return used;
}

/** B16: the image and model imports that must stay: pinned ones (unless `pinned` is false) and everything the scene uses. */
export function keptImports(doc: Draft<SceneDoc> | SceneDoc, pinned = true): Set<string> {
  const kept = referencedLookImages(doc);
  if (pinned) for (const [id, file] of Object.entries(doc.imports ?? {})) if (file.pinned) kept.add(id);
  for (const entity of Object.values(doc.entities)) {
    // B17: imported characters use their model.
    if (entity.kind === 'character' && entity.source.type === 'imported') kept.add(entity.source.importId);
    if (entity.kind !== 'prop') continue;
    kept.add(entity.assetId);
    if (entity.image) kept.add(entity.image.importId);
    for (const override of Object.values(entity.materials)) if (override.textureId) kept.add(override.textureId);
  }
  const surfaces = doc.room?.surfaces;
  if (surfaces) {
    kept.add(surfaces.floor.materialId);
    if (surfaces.walls.wallpaperId) kept.add(surfaces.walls.wallpaperId);
    for (const wall of Object.values(surfaces.walls.overrides ?? {})) if (wall?.wallpaperId) kept.add(wall.wallpaperId);
  }
  return kept;
}

/** Removes image (and model) imports nothing uses and nobody pinned. */
export function pruneImageImports(doc: Draft<SceneDoc>): void {
  if (!doc.imports) return;
  const kept = keptImports(doc);
  for (const [id, file] of Object.entries(doc.imports)) if (file.kind !== 'audio' && !kept.has(id)) delete doc.imports[id];
  if (Object.keys(doc.imports).length === 0) delete doc.imports;
}

/** Adds imported files to the document (existing records are kept). */
export function addImports(doc: Draft<SceneDoc>, files: readonly ImportedFile[] | undefined): void {
  for (const file of files ?? []) {
    doc.imports ??= {};
    doc.imports[file.id] ??= plain(file);
  }
}
