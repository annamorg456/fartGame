import { describe, expect, it } from 'vitest';
import { patternRepeat } from './garmentLook.ts';
import { applyUv, insidePrint, printMatrix, tileMatrix } from './garmentPrints.ts';

describe('pattern and print UV mapping (SWIM1, SPEC §40.3)', () => {
  it('an unrotated tile is the B8 pattern repeat on both axes', () => {
    const m = tileMatrix({ tileM: 0.1, scale: 1.5, rotationDeg: 0, uvDensity: 0.9 });
    const repeat = patternRepeat(0.1, 1.5, 0.9);
    expect(m[0]).toBeCloseTo(repeat);
    expect(m[4]).toBeCloseTo(repeat);
    expect(m[1]).toBeCloseTo(0);
    expect(m[3]).toBeCloseTo(0);
  });

  it('one tile spans tileM × scale metres on every garment, whatever the rotation', () => {
    for (const rotationDeg of [0, 30, 90, -135]) {
      for (const uvDensity of [0.6, 1.2]) {
        const m = tileMatrix({ tileM: 0.08, scale: 2, rotationDeg, uvDensity });
        // A step of 0.16 m along the rotated pattern axis = one tile.
        const t = (rotationDeg * Math.PI) / 180;
        const du = 0.16 * uvDensity * Math.cos(t), dv = 0.16 * uvDensity * Math.sin(t);
        const [x0, y0] = applyUv(m, 0.3, 0.4);
        const [x1, y1] = applyUv(m, 0.3 + du, 0.4 + dv);
        expect(x1 - x0).toBeCloseTo(1);
        expect(y1 - y0).toBeCloseTo(0);
      }
    }
  });

  it('rotation turns the motif: 90° swaps the axes', () => {
    const m = tileMatrix({ tileM: 0.1, scale: 1, rotationDeg: 90, uvDensity: 1 });
    const [x, y] = applyUv(m, 0, 0.1);
    expect(x).toBeCloseTo(1);
    expect(y).toBeCloseTo(0);
  });

  it('image tiles keep the image aspect', () => {
    const m = tileMatrix({ tileM: 0.2, aspect: 0.5, scale: 1, rotationDeg: 0, uvDensity: 1 });
    expect(applyUv(m, 0.2, 0.1)).toEqual([expect.closeTo(1), expect.closeTo(1)]);
  });

  it('a placed print centres on the print centre plus the offset, at its size in metres', () => {
    const base = { center: [0.4, 0.6] as const, offset: [0.05, -0.1] as const, sizeM: 0.12, aspect: 1, scale: 1, rotationDeg: 0, uvDensity: 1 };
    const m = printMatrix(base);
    expect(applyUv(m, 0.45, 0.5)).toEqual([expect.closeTo(0.5), expect.closeTo(0.5)]);
    expect(insidePrint(m, 0.45, 0.5)).toBe(true);
    // Half the print (0.06 m = 0.06 UV) to each side.
    expect(insidePrint(m, 0.45 + 0.059, 0.5)).toBe(true);
    expect(insidePrint(m, 0.45 + 0.061, 0.5)).toBe(false);
    expect(insidePrint(m, 0.1, 0.1)).toBe(false);
    // Twice the scale: twice as wide.
    const big = printMatrix({ ...base, scale: 2 });
    expect(insidePrint(big, 0.45 + 0.11, 0.5)).toBe(true);
    // No centre: the UV middle.
    expect(applyUv(printMatrix({ ...base, center: undefined, offset: [0, 0] }), 0.5, 0.5)).toEqual([expect.closeTo(0.5), expect.closeTo(0.5)]);
  });

  it('a rotated print rotates about its centre; tall images make tall prints', () => {
    const m = printMatrix({ offset: [0, 0], sizeM: 0.1, aspect: 2, scale: 1, rotationDeg: 90, uvDensity: 1 });
    expect(applyUv(m, 0.5, 0.5)).toEqual([expect.closeTo(0.5), expect.closeTo(0.5)]);
    // Rotated 90°: the print's width (0.1) runs along v, its height (0.2) along u.
    expect(insidePrint(m, 0.5, 0.5 + 0.045)).toBe(true);
    expect(insidePrint(m, 0.5, 0.5 + 0.055)).toBe(false);
    expect(insidePrint(m, 0.5 + 0.095, 0.5)).toBe(true);
    expect(insidePrint(m, 0.5 + 0.105, 0.5)).toBe(false);
  });
});
