import { BufferAttribute, BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import type { GarmentSlotInfo } from '../../assets/manifest.ts';
import { outfitFrame } from './outfitState.ts';
import { hatBits, outerBits, PAIR_ATTRIBUTE, pairMaskedGeometry, triangleMasks } from './pairMasks.ts';

const slot = (extra: Partial<GarmentSlotInfo>): GarmentSlotInfo => ({
  category: 'top', occupies: ['upper'], layer: 1, sexes: ['female', 'male'], color: '#ffffff', ...extra,
});

describe('pair masks (SPEC §6.3 step 5, §6.4)', () => {
  it('a triangle carries only the bits all three of its vertices share', () => {
    // Vertices: 0 under jacket+coat (3), 1 under the jacket (1), 2 under nothing, 3 under jacket+coat.
    const masks = [3, 1, 0, 3];
    expect(Array.from(triangleMasks([0, 1, 3, 0, 1, 2, 0, 3, 3], masks))).toEqual([1, 0, 3]);
  });

  it('splits the geometry once per source and shares it', () => {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(12), 3));
    geometry.setAttribute(PAIR_ATTRIBUTE, new BufferAttribute(new Uint16Array([1, 1, 1, 0]), 1));
    geometry.setIndex([0, 1, 2, 1, 2, 3]);
    const split = pairMaskedGeometry(geometry, PAIR_ATTRIBUTE);
    expect(pairMaskedGeometry(geometry, PAIR_ATTRIBUTE)).toBe(split);
    const cells = split.getAttribute('maskCell');
    const index = split.getIndex()!;
    const perTriangle = [0, 1].map((t) => cells.getX(index.getX(t * 3)));
    expect(perTriangle).toEqual([1, 0]);
    // Every vertex of a triangle carries that triangle's mask.
    for (let t = 0; t < 2; t++) {
      const values = [0, 1, 2].map((k) => cells.getX(index.getX(t * 3 + k)));
      expect(new Set(values).size).toBe(1);
    }
    const plain = new BufferGeometry();
    plain.setAttribute('position', new BufferAttribute(new Float32Array(9), 3));
    plain.setIndex([0, 1, 2]);
    expect(pairMaskedGeometry(plain, PAIR_ATTRIBUTE)).toBe(plain);
  });

  it('worn outerwear and hats set their bits; other garments set none', () => {
    const worn = [slot({}), slot({ category: 'outer', occupies: ['outer'], pairBit: 2 }), slot({ category: 'accessory', occupies: ['head'], hidesHairTop: true, hatBit: 1 })];
    expect(outerBits(worn)).toBe(2);
    expect(hatBits(worn)).toBe(1);
    expect(outerBits([slot({}), undefined])).toBe(0);
    expect(hatBits([slot({ category: 'accessory', occupies: ['eyes'] })])).toBe(0);
  });

  it('the outfit frame combines the underlayer rule, body cells, lift and pair bits', () => {
    const slots: Record<string, GarmentSlotInfo> = {
      'garment.dress': slot({ category: 'full', occupies: ['upper', 'lower'] }),
      'garment.coat': slot({ category: 'outer', occupies: ['outer'], requires: ['upper'], pairBit: 2 }),
      'garment.cap': slot({ category: 'accessory', occupies: ['head'], hidesHairTop: true, hatBit: 2 }),
      'garment.boots': slot({ category: 'footwear', occupies: ['feet'], lift: { female: 0.017 } }),
    };
    const pieces = [{ id: 'underlayer_top', region: 'under_upper', hidesCells: [1] }, { id: 'underlayer_briefs', region: 'under_lower', hidesCells: [2] }];
    const cells: Record<string, number[]> = { 'garment.dress': [3, 4], 'garment.coat': [5] };
    const frame = outfitFrame(Object.keys(slots), (id) => slots[id], 'female', pieces, (id) => cells[id]);
    expect(frame.underlayer).toEqual([]);
    expect([...frame.hiddenCells].sort()).toEqual([3, 4, 5]);
    expect(frame.lift).toBe(0.017);
    expect(frame.outerBits).toBe(2);
    expect(frame.hatBits).toBe(2);
  });
});
