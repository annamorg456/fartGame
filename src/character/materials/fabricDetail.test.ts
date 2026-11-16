import { describe, expect, it } from 'vitest';
import { weaveRepeat } from './fabricDetail.ts';
import { FABRIC_WEAVES, FABRICS } from './garmentLook.ts';

describe('fabric detail (CLOTH1)', () => {
  it('tiles a weave at its real size on every garment', () => {
    // A 1 cm tile on a garment with 0.5 UV units per metre repeats 200 times per UV unit.
    expect(weaveRepeat(0.01, 0.5)).toBeCloseTo(200, 6);
    // Twice the UV density means half the repeats: the weave keeps its size in metres.
    expect(weaveRepeat(0.01, 1)).toBeCloseTo(100, 6);
  });

  it('never divides by zero', () => {
    expect(Number.isFinite(weaveRepeat(0, 0))).toBe(true);
  });

  it('gives every fabric preset a weave', () => {
    for (const fabric of FABRICS) {
      expect(FABRIC_WEAVES[fabric].weave.length).toBeGreaterThan(0);
      expect(FABRIC_WEAVES[fabric].strength).toBeGreaterThan(0);
    }
  });
});
