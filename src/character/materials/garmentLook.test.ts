import { describe, expect, it } from 'vitest';
import { HARDWARE_PRESETS } from './swimLook.ts';
import {
  clampScale, DEFAULT_SECONDARY, FABRIC_PRESETS, FABRICS, lookKey, patchLook, patternRepeat, resolveLook, scaleToSlider, sliderToScale,
} from './garmentLook.ts';

const JEANS = { color: '#3B5577', fabric: 'denim' as const };

describe('garment looks (SPEC §6.5)', () => {
  it('resolves missing fields from the garment defaults', () => {
    expect(resolveLook(undefined, JEANS)).toEqual({
      color: '#3b5577', secondary: DEFAULT_SECONDARY, pattern: 'plain', patternScale: 1, patternRotation: 0, fabric: 'denim',
      trim: null, ties: null, hardware: HARDWARE_PRESETS.gold.color, hardwareFinish: 'gold', image: null,
    });
    expect(resolveLook(undefined, { color: '#ffffff' }).fabric).toBe('cotton');
    expect(resolveLook(undefined, { color: '#ffffff', pattern: 'floral' }).pattern).toBe('floral');
  });

  it('stored overrides win; invalid values fall back to the defaults', () => {
    const look = resolveLook({ color: '#AA0000', pattern: 'stripes', patternScale: 9, fabric: 'satin' }, JEANS);
    expect(look).toMatchObject({ color: '#aa0000', secondary: DEFAULT_SECONDARY, pattern: 'stripes', patternScale: 4, fabric: 'satin' });
    const bad = resolveLook({ color: 'red', pattern: 'paisley' as never, fabric: 'silk' as never }, JEANS);
    expect(bad.color).toBe('#3b5577');
    expect(bad.pattern).toBe('plain');
    expect(bad.fabric).toBe('denim');
  });

  it('equal looks share one key; plain looks ignore the secondary color and the scale', () => {
    const a = resolveLook({ color: '#112233' }, JEANS);
    const b = resolveLook({ color: '#112233', secondary: '#ffffff', patternScale: 3 }, JEANS);
    expect(lookKey(a)).toBe(lookKey(b));
    const c = resolveLook({ color: '#112233', pattern: 'dots' }, JEANS);
    const d = resolveLook({ color: '#112233', pattern: 'dots', patternScale: 2 }, JEANS);
    expect(lookKey(c)).not.toBe(lookKey(d));
  });

  it('patches validate, clamp and remove overrides; an empty look is undefined', () => {
    expect(patchLook(undefined, { color: '#ABCDEF' })).toEqual({ color: '#abcdef' });
    expect(patchLook({ color: '#abcdef' }, { color: 'nope' })).toEqual({ color: '#abcdef' });
    expect(patchLook(undefined, { patternScale: 0.01 })).toEqual({ patternScale: 0.25 });
    expect(patchLook({ color: '#abcdef', fabric: 'wool' }, { color: null })).toEqual({ fabric: 'wool' });
    expect(patchLook({ fabric: 'wool' }, { fabric: null })).toBeUndefined();
    expect(patchLook(undefined, { pattern: 'plaid', fabric: 'leather' })).toEqual({ pattern: 'plaid', fabric: 'leather' });
  });

  it('pattern size in metres is the same on every garment: the UV repeat scales with the UV density', () => {
    const tshirt = patternRepeat(0.08, 1, 0.6);
    const jeans = patternRepeat(0.08, 1, 1.2);
    // One tile spans the same metres: (1 / repeat) UV units ÷ density.
    expect(1 / tshirt / 0.6).toBeCloseTo(0.08);
    expect(1 / jeans / 1.2).toBeCloseTo(0.08);
    // Scale 2× = motifs twice as big = half the repeats; the scale range is 0.25–4×.
    expect(patternRepeat(0.08, 2, 0.6)).toBeCloseTo(tshirt / 2);
    expect(patternRepeat(0.08, 100, 0.6)).toBeCloseTo(tshirt / 4);
    expect(patternRepeat(0.08, 1, undefined)).toBeGreaterThan(0);
  });

  it('the scale slider is logarithmic and round-trips', () => {
    expect(sliderToScale(0)).toBeCloseTo(0.25);
    expect(sliderToScale(0.5)).toBeCloseTo(1);
    expect(sliderToScale(1)).toBeCloseTo(4);
    for (const s of [0.25, 0.5, 1, 2.5, 4]) expect(sliderToScale(scaleToSlider(s))).toBeCloseTo(s);
    expect(clampScale(Number.NaN)).toBe(1);
  });

  it('fabric presets are clearly different: matte cotton, sheen on satin, gloss on leather', () => {
    expect(FABRICS).toHaveLength(13);
    expect(FABRIC_PRESETS.cotton.roughness).toBeGreaterThan(0.85);
    expect(FABRIC_PRESETS.satin.sheen).toBeGreaterThan(FABRIC_PRESETS.cotton.sheen);
    expect(FABRIC_PRESETS.satin.roughness).toBeLessThan(0.4);
    expect(FABRIC_PRESETS.leather.clearcoat).toBeGreaterThan(0.3);
    expect(FABRIC_PRESETS.cotton.clearcoat).toBe(0);
  });
});
