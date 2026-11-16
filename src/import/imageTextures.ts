// Imported images as textures (SPEC §12, B16): walls (wallpaper) and floor tile them at a real size (the shells' UVs
// are in meters), imported models take them as a material's color map. Every use shares the decoded image of the
// import (src/character/materials/garmentImages.ts: decoded once per content hash, capped at 2048 px); each use gets
// its own Texture object for its repeat and orientation. Browser only.
import { type Texture } from 'three';
import { importedImageLoader } from '../character/materials/garmentImages.ts';
import type { SurfaceTextures } from '../assets/textureCache.ts';

/** Image import ids ('image.<hash>'), as stored in surfaces, prop images and material overrides. */
export const isImageImportId = (id: string | null | undefined): id is string => typeof id === 'string' && id.startsWith('image.');

/** Width of one tile of an image used as wallpaper or floor, in meters (the height follows the image's aspect). */
export const IMAGE_SURFACE_TILE_M: Readonly<Record<'wall' | 'floor', number>> = { wall: 1.2, floor: 1 };

const surfaces = new Map<string, Promise<SurfaceTextures | null>>();
const materialMaps = new Map<string, Promise<Texture | null>>();

/** The decoded image and its height / width (null when the import or its bytes are missing). */
export function loadImportedImage(importId: string): Promise<{ texture: Texture; aspect: number } | null> {
  return importedImageLoader(importId);
}

/** An image as a surface texture set: tiling every `tileM` meters across (no normal or roughness map). */
export function imageSurfaceTextures(importId: string, tileM: number): Promise<SurfaceTextures | null> {
  const key = `${importId}|${tileM}`;
  let pending = surfaces.get(key);
  if (!pending) {
    pending = importedImageLoader(importId).then((loaded) => {
      if (!loaded) return null;
      const map = loaded.texture.clone();
      map.repeat.set(1 / tileM, 1 / (tileM * loaded.aspect));
      map.needsUpdate = true;
      return { map, normalMap: null, roughnessMap: null };
    });
    pending.then((done) => {
      if (!done) surfaces.delete(key);
    }, () => surfaces.delete(key));
    surfaces.set(key, pending);
  }
  return pending;
}

/**
 * An image as a model material's color map. glTF UVs have v down (as the decoded image); OBJ and FBX UVs have v up,
 * so their copy is flipped.
 */
export function imageMaterialMap(importId: string, flipY: boolean): Promise<Texture | null> {
  const key = `${importId}|${flipY ? 'flip' : 'gltf'}`;
  let pending = materialMaps.get(key);
  if (!pending) {
    pending = importedImageLoader(importId).then((loaded) => {
      if (!loaded) return null;
      const map = loaded.texture.clone();
      map.flipY = flipY;
      map.repeat.set(1, 1);
      map.needsUpdate = true;
      return map;
    });
    pending.then((done) => {
      if (!done) materialMaps.delete(key);
    }, () => materialMaps.delete(key));
    materialMaps.set(key, pending);
  }
  return pending;
}
