/// <reference types="node" />
// ATT3 (SPEC §33.4): the generated manifest carries the 18 Everyday & Absurd props with their metadata (plus the prank
// boxes in the same category: BOX1's four and follow-up #32's sizes and looks, hollowBoxes.test.ts).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { manifestSchema } from './manifest.ts';

const manifest = manifestSchema.parse(JSON.parse(readFileSync(join(process.cwd(), 'public', 'assets', 'manifest.json'), 'utf8')));
const everyday = manifest.assets.filter((a) => a.category === 'everyday');
const byId = new Map(everyday.map((a) => [a.id, a]));

const HOLLOW = ['cardboard_box_small', 'cardboard_box_medium', 'cardboard_box_large', 'frying_pan', 'cooking_pot', 'bucket',
  'laundry_basket', 'trash_bin', 'inflatable_pool'];
const SEATS = ['stool', 'small_table', 'plastic_chair', 'office_chair', 'bean_bag'];
const CLOSED = ['shoebox', 'pizza_box', 'microwave', 'washing_machine'];

describe('Everyday & Absurd props (ATT3)', () => {
  it('has all 18 props with thumbnails, self-made or CC0', () => {
    // Plus the films' cuff bench and seat boxes (the F45 snapshot), in the same category.
    const FILM_PROPS = new Set(['prop.cuff_bench', 'prop.seat_box', 'prop.seat_box_chair']);
    expect(everyday.filter((a) => !a.id.startsWith('prop.hollow_box') && !FILM_PROPS.has(a.id))).toHaveLength(18);
    for (const name of [...HOLLOW, ...SEATS, ...CLOSED]) {
      const asset = byId.get(`prop.${name}`);
      expect(asset, name).toBeDefined();
      expect(asset?.thumbnail, name).toBeTruthy();
      for (const license of [asset?.license, ...(asset?.credits ?? [])]) expect(['self', 'CC0-1.0']).toContain(license?.spdx);
    }
  });

  it('stays within the triangle budgets', () => {
    for (const asset of everyday) {
      const budget = asset.id === 'prop.washing_machine' || asset.id === 'prop.office_chair' ? 10_000 : 5_000;
      expect(asset.stats.triangles, asset.id).toBeLessThanOrEqual(budget);
    }
  });

  it('declares hollow metadata with the inner floor below the rim, inside the prop', () => {
    for (const name of HOLLOW) {
      const asset = byId.get(`prop.${name}`);
      const hollow = asset?.hollow;
      expect(hollow, name).toBeDefined();
      if (!hollow || !asset?.dimensions) continue;
      expect(hollow.innerFloorHeight).toBeGreaterThanOrEqual(0);
      expect(hollow.innerFloorHeight).toBeLessThan(hollow.rimHeight);
      expect(hollow.rimHeight).toBeLessThanOrEqual(asset.dimensions[1] + 0.005);
    }
    for (const name of [...SEATS, ...CLOSED]) expect(byId.get(`prop.${name}`)?.hollow, name).toBeUndefined();
  });

  it('has sit anchors on the stool, the chairs and the bean bag, at their seat heights', () => {
    for (const name of ['stool', 'plastic_chair', 'office_chair', 'bean_bag']) {
      const asset = byId.get(`prop.${name}`);
      const sit = asset?.anchors?.find((a) => a.type === 'sit');
      expect(sit, name).toBeDefined();
      if (!sit || !asset?.dimensions) continue;
      expect(sit.position[1]).toBeCloseTo(sit.surfaceHeight, 3);
      expect(sit.surfaceHeight).toBeLessThan(asset.dimensions[1]);
    }
  });

  it('declares a front on the chairs, the bean bag and the appliances', () => {
    for (const name of ['plastic_chair', 'office_chair', 'bean_bag', 'microwave', 'washing_machine']) {
      expect(byId.get(`prop.${name}`)?.front, name).toEqual([0, 0, 1]);
    }
  });
});
