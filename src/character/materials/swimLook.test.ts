import { describe, expect, it } from 'vitest';
import { FABRIC_PRESETS, FABRIC_WEAVES, lookKey, patchLook, resolveLook, SWIM_FABRICS, SWIM_PATTERNS } from './garmentLook.ts';
import {
  adoptMatchingLook, cleanLookImage, HARDWARE_PRESETS, type LookImage, matchedLook, matchingPartners, normalizeDeg, type PairOf,
  syncMatchingSet,
} from './swimLook.ts';

const BIKINI = { color: '#E04A5F', fabric: 'lycra' as const };
const IMAGE: LookImage = { importId: 'image.0123456789abcdef', mode: 'print', scale: 1.5, rotation: 30, offset: [0.1, -0.05] };

describe('swim look zones in the resolver (SWIM1, SPEC §40.3)', () => {
  it('zone colors default to the fabric (trim, ties) and the finish (hardware)', () => {
    const look = resolveLook(undefined, BIKINI);
    expect(look.trim).toBeNull();
    expect(look.ties).toBeNull();
    expect(look.hardwareFinish).toBe('gold');
    expect(look.hardware).toBe(HARDWARE_PRESETS.gold.color);
    expect(resolveLook({ hardwareFinish: 'silver' }, BIKINI).hardware).toBe(HARDWARE_PRESETS.silver.color);
  });

  it('stored zone colors win, invalid ones are ignored; an explicit hardware color beats the finish color', () => {
    const look = resolveLook({ trim: '#FFFFFF', ties: '#000000', hardware: '#123456', hardwareFinish: 'black' }, BIKINI);
    expect(look).toMatchObject({ trim: '#ffffff', ties: '#000000', hardware: '#123456', hardwareFinish: 'black' });
    const bad = resolveLook({ trim: 'white', hardwareFinish: 'brass' as never }, BIKINI);
    expect(bad.trim).toBeNull();
    expect(bad.hardwareFinish).toBe('gold');
  });

  it('every zone, finish, rotation and image changes the material key', () => {
    const base = lookKey(resolveLook({ pattern: 'leopard' }, BIKINI));
    for (const look of [
      { pattern: 'leopard' as const, trim: '#ffffff' }, { pattern: 'leopard' as const, ties: '#ffffff' },
      { pattern: 'leopard' as const, hardware: '#ffffff' }, { pattern: 'leopard' as const, hardwareFinish: 'tortoiseshell' as const },
      { pattern: 'leopard' as const, patternRotation: 45 }, { pattern: 'leopard' as const, image: IMAGE },
      { pattern: 'leopard' as const, image: { ...IMAGE, offset: [0.2, 0] as [number, number] } },
    ]) expect(lookKey(resolveLook(look, BIKINI)), JSON.stringify(look)).not.toBe(base);
    // Tiles ignore the print offset.
    const tile = { ...IMAGE, mode: 'tile' as const };
    expect(lookKey(resolveLook({ image: tile }, BIKINI))).toBe(lookKey(resolveLook({ image: { ...tile, offset: [0.3, 0.3] } }, BIKINI)));
  });

  it('patches validate zones, finish, rotation and images; null removes them', () => {
    expect(patchLook(undefined, { trim: '#ABCDEF', hardwareFinish: 'silver' })).toEqual({ trim: '#abcdef', hardwareFinish: 'silver' });
    expect(patchLook(undefined, { patternRotation: 370 })).toEqual({ patternRotation: 10 });
    expect(patchLook({ patternRotation: 10 }, { patternRotation: 360 })).toBeUndefined();
    expect(patchLook(undefined, { image: { ...IMAGE, scale: 99 } })?.image?.scale).toBe(4);
    expect(patchLook({ image: IMAGE }, { image: null })).toBeUndefined();
    expect(patchLook(undefined, { image: { ...IMAGE, importId: '' } })).toBeUndefined();
    expect(patchLook({ ties: '#000000' }, { ties: null })).toBeUndefined();
  });

  it('images are cleaned: modes, scale, rotation and offsets are bounded', () => {
    expect(cleanLookImage({ importId: 'x', mode: 'print', scale: 0, rotation: 540, offset: [5, -5] }))
      .toEqual({ importId: 'x', mode: 'print', scale: 0.25, rotation: -180, offset: [1, -1] });
    expect(cleanLookImage({ importId: 'x', mode: 'stretch' })).toBeNull();
    expect(normalizeDeg(-190)).toBe(170);
    expect(normalizeDeg(Number.NaN)).toBe(0);
  });

  it('swim fabrics and patterns are complete and distinct', () => {
    expect(SWIM_FABRICS).toHaveLength(7);
    for (const f of SWIM_FABRICS) expect(FABRIC_WEAVES[f]).toBeDefined();
    expect(FABRIC_PRESETS.wet_look.roughness).toBeLessThan(FABRIC_PRESETS.lycra.roughness);
    expect(FABRIC_PRESETS.wet_look.clearcoat).toBeGreaterThan(0.5);
    expect(FABRIC_PRESETS.metallic.metalness ?? 0).toBeGreaterThan(0);
    expect(FABRIC_PRESETS.velvet.sheen).toBe(1);
    expect(new Set(SWIM_PATTERNS).size).toBe(SWIM_PATTERNS.length);
    expect(SWIM_PATTERNS).toContain('tropical');
  });
});

describe('matching set sync (SWIM1)', () => {
  const pairOf: PairOf = (id) => (id.endsWith('top') ? 'top' : id.endsWith('bottom') ? 'bottom' : undefined);
  const outfit = () => [
    { assetId: 'garment.bikini_top', look: { color: '#112233', pattern: 'dots' as const, trim: '#ffffff', image: IMAGE } },
    { assetId: 'garment.bikini_bottom', look: { color: '#999999', fabric: 'velvet' as const } },
    { assetId: 'garment.sandals', look: { color: '#000000' } },
  ];

  it('a top change mirrors colors, pattern, fabric and image to the bottom only', () => {
    const items = outfit();
    const next = syncMatchingSet(items, 'garment.bikini_top', pairOf);
    expect(next[1]?.look).toEqual({ color: '#112233', pattern: 'dots', trim: '#ffffff', image: IMAGE });
    expect(next[2]).toBe(items[2]);
    expect(next[0]).toBe(items[0]);
    // The input is untouched; the image is a copy.
    expect(items[1]?.look.color).toBe('#999999');
    expect(next[1]?.look?.image).not.toBe(IMAGE);
  });

  it('a bottom change mirrors to the top; one-pieces and other garments have no partner', () => {
    const next = syncMatchingSet(outfit(), 'garment.bikini_bottom', pairOf);
    expect(next[0]?.look).toEqual({ color: '#999999', fabric: 'velvet' });
    expect(matchingPartners(outfit(), 'garment.sandals', pairOf)).toEqual([]);
    expect(syncMatchingSet(outfit(), 'garment.sandals', pairOf)).toEqual(outfit());
  });

  it('missing source fields fall back to the source slot defaults, so both pieces really match', () => {
    expect(matchedLook({ pattern: 'stripes' }, { color: '#ff0000' }, { color: '#00ff00', fabric: 'lycra' }))
      .toEqual({ pattern: 'stripes', color: '#00ff00', fabric: 'lycra' });
    expect(matchedLook(undefined, { color: '#ff0000' })).toBeUndefined();
  });

  it('a newly worn piece takes the partner look', () => {
    const items = [{ assetId: 'garment.bikini_bottom', look: { color: '#abcdef' } }, { assetId: 'garment.swim_halter_top' }];
    const next = adoptMatchingLook(items, 'garment.swim_halter_top', pairOf, () => ({ fabric: 'ribbed' }));
    expect(next[1]?.look).toEqual({ color: '#abcdef', fabric: 'ribbed' });
    expect(next[0]).toBe(items[0]);
  });
});
