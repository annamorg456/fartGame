import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type AssetEntry, manifestSchema } from '../assets/manifest.ts';
import { EMPTY_THUMBNAIL_INDEX, publishedThumbnail } from '../assets/thumbnailIndex.ts';
import { presetLookHash } from '../character/presets/preset.ts';
import { SHIPPED_PRESETS } from '../data/characters/index.ts';
import {
  clipShot, frameBox, garmentShot, hairShot, presetShot, presetThumbnailKey, SHOT_FOV_DEG, THUMBNAIL_RENDER_VERSION,
} from './thumbnailShots.ts';

const manifest = manifestSchema.parse(JSON.parse(readFileSync(join(process.cwd(), 'public', 'assets', 'manifest.json'), 'utf8')));
const byId = new Map<string, AssetEntry>(manifest.assets.map((a) => [a.id, a]));
const get = (id: string): AssetEntry => byId.get(id) as AssetEntry;

describe('thumbnail shots', () => {
  it('frames every preset the same way (full body, standing, time 0)', () => {
    for (const p of SHIPPED_PRESETS) {
      const shot = presetShot(p);
      expect(shot.framing).toBe('full');
      expect(shot.clipId).toBe('clip.stand_relaxed');
      expect(shot.time).toBe(0);
      expect(shot.body).toEqual(p.body);
    }
  });

  it('keys preset thumbnails by render version and look', () => {
    const p = SHIPPED_PRESETS[0]!;
    expect(presetThumbnailKey(p)).toBe(`preset:v${THUMBNAIL_RENDER_VERSION}:${presetLookHash(p)}`);
    expect(presetThumbnailKey({ ...p, hair: { ...p.hair, color: '#ffffff' } })).not.toBe(presetThumbnailKey(p));
  });

  it('frames garments on their region and puts outerwear over a t-shirt', () => {
    expect(garmentShot(get('garment.sneakers'))?.framing).toBe('feet');
    expect(garmentShot(get('garment.glasses'))?.framing).toBe('head');
    expect(garmentShot(get('garment.jeans'))?.framing).toBe('full');
    expect(garmentShot(get('garment.coat'))?.outfit.items.map((i) => i.assetId)).toEqual(['garment.tshirt', 'garment.coat']);
    expect(garmentShot(get('garment.polo'))?.sex).toBe('male');
    expect(garmentShot(get('clip.waving'))).toBeNull();
  });

  it('shows hair and beards on the head, clips halfway through', () => {
    const beard = hairShot(get('hair.beard_full'));
    expect(beard?.sex).toBe('male');
    expect(beard?.head.beardId).toBe('hair.beard_full');
    expect(hairShot(get('hair.bob'))?.hair.styleId).toBe('hair.bob');
    expect(hairShot(get('hair.bob'))?.framing).toBe('head');
    const wave = get('clip.waving');
    expect(clipShot(wave)?.time).toBeCloseTo((wave.clip?.duration ?? 0) / 2);
    expect(clipShot(get('clip.stand_neutral'))?.time).toBe(0);
    expect(clipShot(get('clip.hand_grip'))).toBeNull();
  });

  it('fits a box in the frame with the same angle for every subject', () => {
    const tall = frameBox([-0.3, 0, -0.2], [0.3, 1.9, 0.2], 0.8);
    const short = frameBox([-0.3, 0, -0.2], [0.3, 1.5, 0.2], 0.8);
    expect(tall.direction).toEqual(short.direction);
    expect(tall.target[1]).toBeCloseTo(0.95);
    expect(tall.distance).toBeGreaterThan(short.distance);
    // The box's height (with the margin) fits the vertical field of view.
    const half = Math.tan(((SHOT_FOV_DEG * Math.PI) / 180) / 2) * (tall.distance - 0.3);
    expect(half * 2).toBeGreaterThanOrEqual(1.9);
    // A wide pose (arms out) backs the camera off.
    expect(frameBox([-1, 0, -0.2], [1, 1.5, 0.2], 0.8).distance).toBeGreaterThan(short.distance);
  });
});

describe('published thumbnail index', () => {
  const index = { renderVersion: THUMBNAIL_RENDER_VERSION, items: { 'preset.maya': { file: 'presets/preset.maya.webp', hash: 'abc' } } };

  it('uses an entry only for the same render version and look', () => {
    expect(publishedThumbnail(index, 'preset.maya', THUMBNAIL_RENDER_VERSION, 'abc')).toMatch(/thumbnails\/presets\/preset\.maya\.webp$/);
    expect(publishedThumbnail(index, 'preset.maya', THUMBNAIL_RENDER_VERSION, 'other')).toBeNull();
    expect(publishedThumbnail(index, 'preset.maya', THUMBNAIL_RENDER_VERSION + 1, 'abc')).toBeNull();
    expect(publishedThumbnail(index, 'preset.nobody', THUMBNAIL_RENDER_VERSION)).toBeNull();
    expect(publishedThumbnail(EMPTY_THUMBNAIL_INDEX, 'preset.maya', THUMBNAIL_RENDER_VERSION)).toBeNull();
  });
});
