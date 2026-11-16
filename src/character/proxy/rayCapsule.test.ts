import { describe, expect, it } from 'vitest';
import type { Capsule } from './capsules.ts';
import { rayCapsule, rayCapsules } from './rayCapsule.ts';

const upright: Capsule = { id: 'spine', a: [0, 0, 0], b: [0, 1, 0], radius: 0.2 };

describe('ray against proxy capsules (PERF8)', () => {
  it('hits the cylinder side at the radius', () => {
    expect(rayCapsule([0, 0.5, 5], [0, 0, -1], upright)).toBeCloseTo(4.8, 9);
  });

  it('hits the end caps above and below the segment', () => {
    expect(rayCapsule([0, 5, 0], [0, -1, 0], upright)).toBeCloseTo(3.8, 9);
    expect(rayCapsule([0, 1.1, 5], [0, 0, -1], upright)).toBeCloseTo(5 - Math.sqrt(0.04 - 0.01), 9);
  });

  it('misses beside it and behind the origin', () => {
    expect(rayCapsule([0.3, 0.5, 5], [0, 0, -1], upright)).toBeNull();
    expect(rayCapsule([0, 0.5, 5], [0, 0, 1], upright)).toBeNull();
  });

  it('a margin widens the radius; inside counts as 0', () => {
    expect(rayCapsule([0.25, 0.5, 5], [0, 0, -1], upright, 0.06)).not.toBeNull();
    expect(rayCapsule([0, 0.5, 0], [0, 0, -1], upright)).toBe(0);
  });

  it('picks the nearest capsule', () => {
    const near: Capsule = { id: 'near', a: [0, 0, 2], b: [0, 1, 2], radius: 0.1 };
    expect(rayCapsules([0, 0.5, 5], [0, 0, -1], [upright, near])).toBeCloseTo(2.9, 9);
    expect(rayCapsules([5, 0.5, 5], [0, 0, -1], [upright, near])).toBeNull();
  });
});
