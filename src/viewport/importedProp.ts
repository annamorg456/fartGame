// Prop view helpers for B16 (SPEC §12): the import record of an imported model prop, the image a TV or picture frame
// shows, and imported images as material color maps. Used by PropView.tsx.
import { useLayoutEffect } from 'react';
import type { Object3D } from 'three';
import { useAssets } from '../app/assets.ts';
import { useDoc } from '../app/editorStore.ts';
import type { AssetEntry } from '../assets/manifest.ts';
import type { ResolvedTexture } from '../assets/materialOverrides.ts';
import type { ImportedFile, PropImage } from '../document/types.ts';
import { applyPropImage } from '../import/imageTargets.ts';
import { imageMaterialMap, isImageImportId, loadImportedImage } from '../import/imageTextures.ts';
import { isImportedAssetId } from '../import/modelImport.ts';

/** The import record of an imported model prop (undefined for shipped assets); re-renders when imports change. */
export function useImportedModel(assetId: string | undefined): ImportedFile | undefined {
  useAssets((s) => s.importsVersion);
  return useDoc((s) => (assetId && isImportedAssetId(assetId) ? s.doc.imports?.[assetId] : undefined));
}

/** Shows the prop's image on its screen or artwork (or restores the asset's own look). */
export function usePropImage(model: Object3D | null, image: PropImage | undefined): void {
  const importId = image?.importId;
  const fit = image?.fit;
  useLayoutEffect(() => {
    if (!model) return;
    if (!importId || !fit) {
      applyPropImage(model, null, null);
      return;
    }
    let alive = true;
    void loadImportedImage(importId).then((loaded) => {
      if (alive) applyPropImage(model, loaded, { importId, fit });
    }, (error: unknown) => console.warn(`Could not load imported image ${importId}`, error));
    return () => {
      alive = false;
    };
  }, [model, importId, fit]);
}

/** An imported image as a material color map (OBJ and FBX UVs have v up, glTF v down). */
export async function resolveImageTexture(id: string, asset: AssetEntry): Promise<[string, ResolvedTexture] | null> {
  if (!isImageImportId(id)) return null;
  const flip = asset.tags.includes('obj') || asset.tags.includes('fbx');
  const map = await imageMaterialMap(id, flip);
  return map ? [id, { textures: { map, normalMap: null, roughnessMap: null }, roughness: 0.7 }] : null;
}
