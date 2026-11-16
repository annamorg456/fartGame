// BL1: blanket shape function, capsule heightfield and fart bump (SPEC §28.1).
import { describe, expect, it } from 'vitest';
import { bumpEnvelope, BUMP_LIFE, fartBump } from './fartBump.ts';
import { capsuleTop, Heightfield } from './heightfield.ts';
import { bedSupport, clothSize, defaultBlanketParams } from './model.ts';
import {
  coverFromZ, evalPoint, fillGrid, foldLength, GRID_ACROSS, GRID_ALONG, gridNormals, gripPoints, prepareShape, type ShapeInput, smax,
} from './shape.ts';

const support = bedSupport('furniture.bed_double');
const base: ShapeInput = { cover: 1, fold: 0.4, sideLiftL: 0, sideLiftR: 0, wrinkle: 0, seed: 1 };
const at = (params: Partial<ShapeInput>, a: number, w: number, field: Heightfield | null = null): number[] => {
  const out = [0, 0, 0];
  evalPoint(prepareShape({ ...base, ...params }, support), a, w, field, out);
  return out;
};
const footZ = support.centerZ + support.length / 2;
const restY = support.top + support.thickness / 2;

describe('blanket shape', () => {
  it('lies flat on the mattress at cover 1, from the cover head line', () => {
    const [x, y, z] = at({}, 0, 0);
    expect(x).toBeCloseTo(0);
    expect(y).toBeCloseTo(restY);
    expect(z).toBeCloseTo(support.coverHeadZ);
    expect(at({}, 0.7, 0.3)[1]).toBeCloseTo(restY);
  });

  it('hangs down over the side and foot edges, never below the floor', () => {
    const { width, length } = clothSize(support);
    const side = at({}, 0.7, width / 2);
    expect(side[0]).toBeGreaterThan(support.width / 2);
    expect(side[1]).toBeLessThan(support.top - 0.15);
    const foot = at({}, length, 0);
    expect(foot[2]).toBeGreaterThan(footZ);
    expect(foot[1]).toBeLessThan(support.top - 0.15);
    const corner = at({ cover: 0 }, length, width / 2);
    expect(corner[1]).toBeGreaterThanOrEqual(0.01);
  });

  it('folds the head part back on top as cover goes down, and the fold line follows cover', () => {
    expect(foldLength(support, 1)).toBe(0);
    expect(foldLength(support, 0)).toBeGreaterThan(0.8);
    // The head hem now lies on top, toward the foot of the fold line, at least one thickness up.
    const hem = at({ cover: 0.5 }, 0, 0);
    const foldZ = support.coverHeadZ + foldLength(support, 0.5);
    expect(hem[2]).toBeGreaterThan(foldZ);
    expect(hem[1]).toBeGreaterThan(restY + support.thickness * 0.9);
    // Below the hem the base layer stays flat.
    expect(at({ cover: 0.5 }, foldLength(support, 0.5) + 0.2, 0)[1]).toBeCloseTo(restY);
    expect(coverFromZ(support, foldZ)).toBeCloseTo(0.5);
  });

  it('moves the visible top edge smoothly with cover (no jumps)', () => {
    let prev = Number.NEGATIVE_INFINITY;
    for (let c = 1; c >= 0; c -= 0.05) {
      const consts = prepareShape({ ...base, cover: c }, support);
      const front = Math.max(0, consts.F - (Math.PI * consts.R) / 2);
      const out = [0, 0, 0];
      evalPoint(consts, front, 0, null, out);
      expect(out[2]!).toBeGreaterThanOrEqual(prev - 1e-6);
      if (Number.isFinite(prev)) expect(out[2]! - prev).toBeLessThan(0.1);
      prev = out[2]!;
    }
  });

  it('a bigger fold value makes a puffier fold', () => {
    const top = (fold: number): number => {
      const c = prepareShape({ ...base, cover: 0.5, fold }, support);
      const out = [0, 0, 0];
      evalPoint(c, c.F - Math.PI * c.R, 0, null, out);
      return out[1]!;
    };
    expect(top(1)).toBeGreaterThan(top(0) + 0.05);
  });

  it('side lift raises one edge above the mattress and leaves the other hanging', () => {
    const { width } = clothSize(support);
    const left = at({ sideLiftL: 1 }, 0.7, width / 2);
    const right = at({ sideLiftL: 1 }, 0.7, -width / 2);
    expect(left[1]).toBeGreaterThan(support.top + 0.3);
    expect(right[1]).toBeLessThan(support.top - 0.15);
    const half = at({ sideLiftL: 0.5 }, 0.7, width / 2)[1]!;
    expect(half).toBeGreaterThan(right[1]!);
    expect(half).toBeLessThan(left[1]!);
  });

  it('wrinkles are small, seeded and deterministic', () => {
    const a = at({ wrinkle: 1, seed: 7 }, 0.8, 0.2)[1]!;
    expect(at({ wrinkle: 1, seed: 7 }, 0.8, 0.2)[1]).toBe(a);
    expect(Math.abs(a - restY)).toBeLessThan(0.02);
    expect(at({ wrinkle: 1, seed: 8 }, 0.8, 0.2)[1]).not.toBe(a);
  });

  it('rests on the bodies of the heightfield and never below their top', () => {
    const field = new Heightfield(support);
    // A shin lying along the bed, 10 cm above the mattress.
    const y = support.top + 0.1;
    const capsule = { a: [0.3, y, 0.2] as [number, number, number], b: [0.3, y, 0.6] as [number, number, number], radius: 0.05 };
    field.build([capsule]);
    const shinTop = y + 0.05;
    const cloth = at({}, 0.4 - support.coverHeadZ, 0.3, field);
    expect(cloth[1]).toBeGreaterThan(shinTop);
    // Away from the body it is back on the mattress.
    expect(at({}, 0.4 - support.coverHeadZ, -0.5, field)[1]).toBeCloseTo(restY, 2);
  });

  it('fills a grid with finite positions and unit normals facing up on the flat part', () => {
    const c = prepareShape(defaultBlanketParams(), support);
    const count = (GRID_ALONG + 1) * (GRID_ACROSS + 1);
    const positions = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    fillGrid(c, null, positions);
    gridNormals(positions, normals);
    expect(positions.every(Number.isFinite)).toBe(true);
    const mid = (Math.round(GRID_ALONG * 0.7) * (GRID_ACROSS + 1) + GRID_ACROSS / 2) * 3;
    expect(normals[mid + 1]).toBeGreaterThan(0.95);
    expect(Math.hypot(normals[mid]!, normals[mid + 1]!, normals[mid + 2]!)).toBeCloseTo(1);
  });

  it('grip points sit on the cloth', () => {
    const c = prepareShape({ ...base, cover: 0.6 }, support);
    const g = gripPoints(c, null);
    expect(g.cover[1]).toBeGreaterThan(support.top);
    expect(g.left[0]).toBeGreaterThan(0);
    expect(g.right[0]).toBeLessThan(0);
  });

  it('smax is at least the max and blends near equality', () => {
    expect(smax(1, 0, 0.04)).toBe(1);
    expect(smax(0, 0, 0.04)).toBeCloseTo(0.01);
    expect(smax(0.01, 0, 0.04)).toBeGreaterThan(0.01);
  });
});

describe('capsule heightfield', () => {
  it('finds the exact top of a horizontal and a vertical capsule', () => {
    const flat = { a: [0, 1, 0] as [number, number, number], b: [1, 1, 0] as [number, number, number], radius: 0.2 };
    expect(capsuleTop(flat, 0.5, 0)).toBeCloseTo(1.2);
    expect(capsuleTop(flat, 0.5, 0.3)).toBeNull();
    const upright = { a: [0, 0, 0] as [number, number, number], b: [0, 1, 0] as [number, number, number], radius: 0.1 };
    expect(capsuleTop(upright, 0, 0)).toBeCloseTo(1.1);
    // A sloped segment: the top is above its highest end only by the radius at most.
    const sloped = { a: [0, 0, 0] as [number, number, number], b: [1, 1, 0] as [number, number, number], radius: 0.1 };
    const top = capsuleTop(sloped, 1, 0)!;
    expect(top).toBeGreaterThan(1);
    expect(top).toBeLessThanOrEqual(1.1 + 1e-9);
  });

  it('builds heights above the mattress, smooths without lowering the body top, and samples bilinearly', () => {
    const field = new Heightfield(support);
    const y = support.top + 0.12;
    field.build([{ a: [0, y, -0.2], b: [0, y, 0.2], radius: 0.1 }], 0);
    expect(field.any).toBe(true);
    expect(field.sample(0, 0)).toBeGreaterThanOrEqual(0.21);
    expect(field.sample(0, 0)).toBeLessThan(0.23);
    // The skirt reaches past the raw capsule, then fades to zero.
    expect(field.sample(0.13, 0)).toBeGreaterThan(0);
    expect(field.sample(0.6, 0)).toBeCloseTo(0);
    // Out-of-field queries clamp.
    expect(Number.isFinite(field.sample(10, 10))).toBe(true);
  });

  it('ignores capsules below the mattress and caps at 72 capsules', () => {
    const field = new Heightfield(support);
    field.build([{ a: [0, 0.1, 0], b: [0, 0.1, 0.3], radius: 0.1 }]);
    expect(field.any).toBe(false);
    const many = Array.from({ length: 100 }, (_, i) => ({
      a: [-0.7 + (i % 10) * 0.15, support.top + 0.05, -0.9 + Math.floor(i / 10) * 0.19] as [number, number, number],
      b: [-0.7 + (i % 10) * 0.15, support.top + 0.05, -0.85 + Math.floor(i / 10) * 0.19] as [number, number, number],
      radius: 0.03,
    }));
    field.build(many, 0);
    // Capsule 99 (last row) is past the cap: its spot stays near the bare mattress before smoothing spreads neighbors.
    expect(field.sample(-0.7 + 9 * 0.15, -0.9 + 9 * 0.19)).toBeLessThan(field.sample(-0.7, -0.9));
  });

  it('adds a Gaussian bump', () => {
    const field = new Heightfield(support);
    field.build([]);
    field.addBump(0, 0, 0.15, 0.1);
    expect(field.sample(0, 0)).toBeGreaterThan(0.09);
    expect(field.sample(0.6, 0)).toBeLessThan(0.002);
  });
});

describe('fart under the blanket', () => {
  it('inflates in 0.3 s, holds, deflates in 1.5 s', () => {
    expect(bumpEnvelope(-0.1)).toBe(0);
    expect(bumpEnvelope(0)).toBe(0);
    expect(bumpEnvelope(0.3)).toBeCloseTo(1);
    expect(bumpEnvelope(0.5)).toBe(1);
    expect(bumpEnvelope(BUMP_LIFE)).toBe(0);
    expect(bumpEnvelope(BUMP_LIFE - 0.75)).toBeGreaterThan(0);
    expect(fartBump(0, 0, BUMP_LIFE + 0.1)).toBeNull();
    expect(fartBump(0, 0, 0.4, 4)!.height).toBeGreaterThan(fartBump(0, 0, 0.4, 1)!.height);
  });
});
