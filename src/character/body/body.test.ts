import { describe, expect, it } from 'vitest';
import { underlayerState } from '../outfit/underlayer.ts';
import { lowestPoint, standingHeight } from './meta.ts';
import { AGE_MAX, ageYears, BODY_MORPHS, BODY_SLIDERS, bodyInfluences, clampBody, DEFAULT_BODY } from './params.ts';
import { adjustRootTrack } from './rootMotion.ts';

describe('body parameters', () => {
  it('has 11 base sliders plus 19 BODY2 sliders driving 20 + 36 body targets', () => {
    expect(BODY_SLIDERS).toHaveLength(30);
    expect(new Set(BODY_MORPHS).size).toBe(56);
  });

  it('maps bidirectional sliders to up/down targets and leaves the base body at zero', () => {
    const base = bodyInfluences(DEFAULT_BODY);
    expect(Object.values(base).every((v) => v === 0)).toBe(true);
    const body = bodyInfluences({ ...DEFAULT_BODY, weight: 0.6, legLength: -0.5 });
    expect(body.weight_up).toBeCloseTo(0.6);
    expect(body.weight_down).toBe(0);
    expect(body.legs_short).toBeCloseTo(0.5);
    expect(body.legs_long).toBe(0);
  });

  it('splits the age slider around the 25-year-old base, up to 26 at most (follow-up #31)', () => {
    expect(bodyInfluences({ ...DEFAULT_BODY, age: 0 }).age_young).toBeCloseTo(1);
    // Older values (files saved before follow-up #31) are clamped to the oldest allowed look.
    expect(bodyInfluences({ ...DEFAULT_BODY, age: 1 })).toEqual(bodyInfluences({ ...DEFAULT_BODY, age: AGE_MAX }));
    expect(bodyInfluences({ ...DEFAULT_BODY, age: AGE_MAX }).age_young).toBe(0);
    expect(ageYears(0)).toBe(20);
    expect(ageYears(0.25)).toBe(25);
    expect(ageYears(AGE_MAX)).toBe(26);
  });

  it('clamps out-of-range and non-finite values (adult proportions only)', () => {
    const body = clampBody({ ...DEFAULT_BODY, height: 0.5, weight: 3, age: Number.NaN });
    expect(body.height).toBe(0.88);
    expect(body.weight).toBe(1);
    expect(body.age).toBe(0);
  });
});

describe('ground and height', () => {
  const meta = { bounds: { minY: 0.01, maxY: 1.65 }, boundsDeltas: { legs_long: [-0.08, 0] as [number, number] } };

  it('keeps the lowest point linear in the influences', () => {
    expect(lowestPoint(meta, {})).toBeCloseTo(0.01);
    expect(lowestPoint(meta, { legs_long: 0.5 })).toBeCloseTo(-0.03);
  });

  it('measures the standing height with morphs and the height scale', () => {
    expect(standingHeight(meta, {}, 1)).toBeCloseTo(1.64);
    expect(standingHeight(meta, { legs_long: 1 }, 1)).toBeCloseTo(1.72);
    expect(standingHeight(meta, {}, 0.88)).toBeCloseTo(1.64 * 0.88);
  });
});

describe('root motion', () => {
  it('re-bases absolute pelvis keys on the corrected rest and scales them by the leg ratio', () => {
    const source = [0, 1, 0, 0.1, 1.02, 0];
    const out = new Float32Array(6);
    adjustRootTrack(source, out, [0, 1, 0], [0, 1.1, 0]);
    expect(out[1]).toBeCloseTo(1.1);
    expect(out[3]).toBeCloseTo(0.11);
    expect(out[4]).toBeCloseTo(1.1 + 0.022);
  });

  it('is the identity for the base body', () => {
    const source = [0.02, 0.95, 0.01];
    const out = new Float32Array(3);
    adjustRootTrack(source, out, [0, 0.9, 0], [0, 0.9, 0]);
    expect(Array.from(out)).toEqual(Array.from(Float32Array.from(source)));
  });
});

describe('underlayer rule (SPEC §6.2 rule 5)', () => {
  const pieces = [
    { id: 'top', region: 'under_upper', hidesCells: [1] },
    { id: 'briefs', region: 'under_lower', hidesCells: [2, 3] },
  ];

  it('draws every piece when nothing covers it', () => {
    expect(underlayerState(pieces, new Set())).toEqual({ visible: ['top', 'briefs'], hiddenCells: [1, 2, 3] });
  });

  it('hides a covered piece and releases its cells (B7: the covering garment hides its own)', () => {
    expect(underlayerState(pieces, new Set(['upper']))).toEqual({ visible: ['briefs'], hiddenCells: [2, 3] });
    expect(underlayerState(pieces, new Set(['swim_lower']))).toEqual({ visible: ['top'], hiddenCells: [1] });
    expect(underlayerState(pieces, new Set(['upper', 'lower']))).toEqual({ visible: [], hiddenCells: [] });
  });
});
