// App-wide access to the asset registry: loaded once at startup, exposed to React through a tiny store.
// B11: app-rendered garment, hair and clip thumbnails published by tools/thumbnails.ts replace the pipeline's.
import { create } from 'zustand';
import { type AssetRegistry, loadRegistry } from '../assets/registry.ts';
import { loadThumbnailIndex, publishedThumbnail } from '../assets/thumbnailIndex.ts';
import { THUMBNAIL_RENDER_VERSION } from '../export/thumbnailShots.ts';

interface AssetsState {
  registry: AssetRegistry | null;
  error: string | null;
  /** B16: bumped when the imported model entries change (src/app/importedAssets.ts). */
  importsVersion: number;
}

export const useAssets = create<AssetsState>()(() => ({ registry: null, error: null, importsVersion: 0 }));

export async function loadAssets(): Promise<void> {
  try {
    const [registry, index] = await Promise.all([loadRegistry(), loadThumbnailIndex()]);
    const overrides = new Map<string, string>();
    for (const id of Object.keys(index.items)) {
      const url = registry.get(id) ? publishedThumbnail(index, id, THUMBNAIL_RENDER_VERSION) : null;
      if (url) overrides.set(id, url);
    }
    registry.setThumbnailOverrides(overrides);
    useAssets.setState({ registry, error: null });
  } catch (error) {
    useAssets.setState({ error: error instanceof Error ? error.message : String(error) });
  }
}
