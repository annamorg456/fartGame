// Imported images on garments (SWIM1, SPEC §40.3): an image look names a `SceneDoc.imports` file (`kind: 'image'`,
// PNG/JPG); its bytes come from the project assets (memory, project folder or the autosave mirror, like imported
// sounds). The image is decoded once per import id (ids are content hashes), flattened onto white (opaque: alpha is
// ignored, §6.6), capped at 2048 px, and shared by every garment material as an sRGB, repeating, mipmapped texture.
// UVs follow the glTF convention (v down), so the texture is not flipped.
import { trackLoad } from '../../assets/loadTracker.ts';
import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from 'three';
import { docs } from '../../document/store.ts';
import { projectAssets } from '../../persistence/projectAssets.ts';
import type { ImageLoader, ImageTexture } from './garmentMaterial.ts';

const MAX_SIZE = 2048;
const cache = new Map<string, Promise<ImageTexture | null>>();

async function decode(bytes: Uint8Array, mime: string): Promise<ImageTexture> {
  const bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime }));
  const fit = Math.min(1, MAX_SIZE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * fit));
  const height = Math.max(1, Math.round(bitmap.height * fit));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No 2D canvas');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.flipY = false;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return { texture, aspect: height / width };
}

/** Loads the imported image `importId` of the open document (null when it is unknown or its bytes are missing). */
export const importedImageLoader: ImageLoader = (importId) => {
  let pending = cache.get(importId);
  if (!pending) {
    const file = docs.store.getState().doc.imports?.[importId];
    if (!file || file.kind !== 'image') return Promise.resolve(null);
    // PERF10: tracked, so renders wait for imported prints.
    pending = trackLoad(projectAssets.load(file).then((bytes) => (bytes ? decode(bytes, file.mime) : null)));
    pending.then((done) => {
      if (!done) cache.delete(importId);
    }, () => cache.delete(importId));
    cache.set(importId, pending);
  }
  return pending;
};
