import { describe, expect, it } from 'vitest';
import { bakeFoldField, FOLD_FABRICS, foldProfile, foldSlack, foldSpec, type FoldInput } from './foldMaps.ts';

type V = [number, number, number];
// Female rest joints (bind space; Y up, +Z front, +X the body's left), from body.meta.json.
const J: Record<string, V> = {
  pelvis: [0, 0.864, 0.022], spine_01: [0, 0.935, -0.024], spine_02: [0, 0.997, -0.002], spine_03: [0, 1.086, 0.01],
  clavicle_l: [0.024, 1.318, 0.023], upperarm_l: [0.158, 1.302, 0.021], lowerarm_l: [0.321, 1.124, 0.026], hand_l: [0.434, 1, 0.167],
  clavicle_r: [-0.024, 1.318, 0.023], upperarm_r: [-0.158, 1.302, 0.021], lowerarm_r: [-0.321, 1.124, 0.026], hand_r: [-0.434, 1, 0.167],
  thigh_l: [0.1, 0.851, 0.017], calf_l: [0.136, 0.469, 0.048], foot_l: [0.165, 0.069, 0.026],
  thigh_r: [-0.1, 0.851, 0.017], calf_r: [-0.136, 0.469, 0.048], foot_r: [-0.165, 0.069, 0.026],
};

const bake = (points: V[], over: Partial<FoldInput> = {}): ReturnType<typeof bakeFoldField> => bakeFoldField({
  positions: points.flat(), joints: J, gaps: null, spec: foldSpec('garment.tshirt', 'top'), female: true, ...over,
});

/** A ring of points around the vertical axis through (0, y, cz). */
const ring = (y: number, r: number, cz: number, n = 24): V[] => Array.from({ length: n }, (_, i) => {
  const a = (i / n) * Math.PI * 2;
  return [Math.sin(a) * r, y, cz + Math.cos(a) * r];
});

/** A small torso-and-legs point cloud covering every source. */
function cloud(): V[] {
  const out: V[] = [];
  for (let y = 0.4; y <= 1.35; y += 0.02) out.push(...ring(y, 0.14, 0, 18));
  return out;
}

describe('static fold field (CLOTH3)', () => {
  it('is deterministic and independent of the vertex order', () => {
    const points = cloud();
    const spec = { sources: ['waist', 'armpit', 'bust', 'crotch', 'knee', 'whiskers', 'drape', 'shoulder', 'elbow'] as const };
    const a = bake(points, { spec });
    const b = bake(points, { spec });
    expect([...a.phase]).toEqual([...b.phase]);
    expect([...a.weight]).toEqual([...b.weight]);
    const order = points.map((_, i) => i).reverse();
    const c = bake(order.map((i) => points[i]!), { spec });
    order.forEach((src, k) => {
      expect(c.phase[k]).toBe(a.phase[src]);
      expect(c.weight[k]).toBe(a.weight[src]);
    });
    expect([...a.weight].every((w) => w >= 0 && w <= 1 && Number.isFinite(w))).toBe(true);
    expect([...a.phase].every(Number.isFinite)).toBe(true);
    expect(a.weight.some((w) => w > 0.1)).toBe(true);
  });

  it('picks the fold sources by garment and gives swimwear and footwear none', () => {
    expect(foldSpec('garment.swim_bandeau', 'swim_top').sources).toEqual([]);
    expect(foldSpec('garment.sneakers', 'footwear').sources).toEqual([]);
    expect(foldSpec('garment.jeans').sources).toContain('whiskers');
    expect(foldSpec('garment.jeans').honeycomb).toBe(true);
    expect(foldSpec('garment.skirt').sources).toEqual(['drape']);
    expect(foldSpec('garment.future_top', 'top').sources).toContain('armpit');
  });

  it('rings the waist, stronger at the sides than at the front, with the phase rising with height', () => {
    const spec = { sources: ['waist'] as const };
    const side: V = [0.14, J.spine_01![1], J.spine_01![2]];
    const front: V = [0, J.spine_01![1], J.spine_01![2] + 0.14];
    const field = bake([side, front, [0.14, side[1] + 0.01, side[2]]], { spec });
    expect(field.weight[0]).toBeGreaterThan(field.weight[1]!);
    expect(field.weight[1]).toBeGreaterThan(0);
    expect(field.phase[2]! - field.phase[0]!).toBeCloseTo(0.01 / 0.045, 5);
    // Far above the waist: nothing.
    expect(bake([[0.14, 1.2, 0]], { spec }).weight[0]).toBe(0);
  });

  it('folds behind the knee, not in front of it', () => {
    const spec = { sources: ['knee'] as const };
    const knee = J.calf_l!;
    const field = bake([[knee[0], knee[1], knee[2] - 0.06], [knee[0], knee[1], knee[2] + 0.06]], { spec });
    expect(field.weight[0]).toBeGreaterThan(0.2);
    expect(field.weight[1]).toBe(0);
  });

  it('fans from the crotch sideways but not down the inseam', () => {
    const spec = { sources: ['crotch'] as const };
    const cy = J.thigh_l![1] - 0.075;
    const field = bake([[0.07, cy, 0.03], [0, cy - 0.07, 0.03]], { spec });
    expect(field.weight[0]).toBeGreaterThan(0.2);
    expect(field.weight[1]).toBe(0);
  });

  it('draws pull lines from the bust on women only', () => {
    const spec = { sources: ['bust'] as const };
    const points: V[] = [[0.09, 1.08, 0.12], [0.11, 1.15, 0.1], [-0.09, 1.08, 0.12], [-0.11, 1.15, 0.1], [0.06, 1.0, 0.11]];
    expect(bake(points, { spec, female: true }).weight.some((w) => w > 0)).toBe(true);
    expect(bake(points, { spec, female: false }).weight.every((w) => w === 0)).toBe(true);
  });

  it('follows the slack: a tight piece keeps a quarter of its folds', () => {
    const spec = { sources: ['waist'] as const };
    const p: V[] = [[0.14, J.spine_01![1], J.spine_01![2]]];
    const loose = bake(p, { spec, gaps: [0.03] }).weight[0]!;
    const tight = bake(p, { spec, gaps: [0.0005] }).weight[0]!;
    expect(tight / loose).toBeCloseTo(0.25, 2);
    expect(foldSlack(0.02)).toBe(1);
  });

  it('crisp fabrics have narrower ridges than soft ones; satin is liquid', () => {
    expect(foldProfile(0, 2)).toBeCloseTo(1, 6);
    expect(foldProfile(0.5, 1)).toBeCloseTo(0, 6);
    expect(foldProfile(0.2, FOLD_FABRICS.cotton.sharp)).toBeLessThan(foldProfile(0.2, FOLD_FABRICS.jersey.sharp));
    expect(foldProfile(0.2, FOLD_FABRICS.denim.sharp)).toBeLessThan(foldProfile(0.2, FOLD_FABRICS.cotton.sharp));
    expect(foldProfile(0.2, FOLD_FABRICS.satin.sharp)).toBeGreaterThan(foldProfile(0.2, FOLD_FABRICS.jersey.sharp));
    expect(FOLD_FABRICS.denim.wear).toBeGreaterThan(0);
    expect(FOLD_FABRICS.satin.aniso).toBeGreaterThan(0);
    expect(FOLD_FABRICS.lycra.height).toBeLessThan(FOLD_FABRICS.cotton.height);
  });
});
