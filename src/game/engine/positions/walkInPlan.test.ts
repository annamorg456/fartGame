import { describe, expect, it } from 'vitest';
import { planWalk, standSpot, type Walkable } from './walkInPlan.ts';

/** Open floor where `ok` says so. */
const floor = (ok: (x: number, z: number) => boolean): Walkable => ({
  walkable: ok,
  nearestWalkable: (x, z) => (ok(x, z) ? { x, z } : null),
});

describe('where she walks in from (E3A)', () => {
  it('stands between her feet, or beside him when they straddle him', () => {
    expect(standSpot({ x: 0.1, z: 1 }, { x: -0.1, z: 1 }, 0)).toEqual({ x: 0, z: 1 });
    const beside = standSpot({ x: 0.35, z: 1 }, { x: -0.35, z: 1 }, 0);
    expect(beside.x).toBeCloseTo(0.57);
    expect(beside.z).toBeCloseTo(1);
  });

  it('comes from in front of her seat when the floor is open there', () => {
    const p = planWalk(floor(() => true), { x: 2, z: 3 }, 0);
    expect(p.from.x).toBeCloseTo(2);
    expect(p.from.z).toBeCloseTo(4.5);
    expect(p.facing).toBe(0);
  });

  it('a shorter walk, then round to a side, when something is in the way', () => {
    expect(planWalk(floor((_x, z) => z < 1.1), { x: 0, z: 0 }, 0).from.z).toBeCloseTo(1);
    const side = planWalk(floor((x, z) => z < 0.3 && x < 2), { x: 0, z: 0 }, 0);
    expect(side.from.z).toBeLessThan(0.31);
    expect(Math.abs(side.from.x)).toBeGreaterThan(0.5);
  });

  it('with no way at all she is already there', () => {
    const p = planWalk(floor(() => false), { x: 1, z: 1 }, 1);
    expect(p.from).toEqual({ x: 1, z: 1 });
  });
});
