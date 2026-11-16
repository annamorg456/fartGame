// Published thumbnails (B11): tools/thumbnails.ts renders presets (and, on request, garments, hair and clips) with
// the offline renderer and writes public/assets/thumbnails/<kind>/*.webp plus index.json. A preset entry carries the
// hash of the look it shows; a stale entry (the preset changed, or an older render version) is ignored and the
// runtime renders the thumbnail instead. A missing index is not an error.
import { z } from 'zod';
import { assetUrl } from './registry.ts';

const indexSchema = z.object({
  renderVersion: z.number().int(),
  items: z.record(z.string(), z.object({ file: z.string().min(1), hash: z.string().optional() })),
});

export type ThumbnailIndex = z.infer<typeof indexSchema>;

export const EMPTY_THUMBNAIL_INDEX: ThumbnailIndex = { renderVersion: 0, items: {} };
export const THUMBNAIL_DIR = 'thumbnails/';

let loading: Promise<ThumbnailIndex> | null = null;

export function loadThumbnailIndex(): Promise<ThumbnailIndex> {
  loading ??= (async () => {
    try {
      const response = await fetch(assetUrl(`${THUMBNAIL_DIR}index.json`));
      if (!response.ok) return EMPTY_THUMBNAIL_INDEX;
      const parsed = indexSchema.safeParse(await response.json());
      return parsed.success ? parsed.data : EMPTY_THUMBNAIL_INDEX;
    } catch {
      return EMPTY_THUMBNAIL_INDEX;
    }
  })();
  return loading;
}

/**
 * URL of a published thumbnail for `id`, or null when there is none, it was rendered with another render version,
 * or (when `hash` is given) it shows another look.
 */
export function publishedThumbnail(index: ThumbnailIndex, id: string, renderVersion: number, hash?: string): string | null {
  const item = index.items[id];
  if (!item || index.renderVersion !== renderVersion) return null;
  if (hash !== undefined && item.hash !== hash) return null;
  return assetUrl(`${THUMBNAIL_DIR}${item.file}`);
}
