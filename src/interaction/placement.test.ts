import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../document/types.ts';
import { freeSpot } from './placement.ts';

describe('freeSpot', () => {
  it('uses the origin when it is free', () => {
    expect(freeSpot([])).toEqual([0, 0, 0]);
    expect(freeSpot([[3, 0, 3]])).toEqual([0, 0, 0]);
  });

  it('never returns a spot next to an existing item', () => {
    const placed: Vec3[] = [];
    for (let i = 0; i < 12; i++) placed.push(freeSpot(placed));
    for (let a = 0; a < placed.length; a++) {
      for (let b = a + 1; b < placed.length; b++) {
        expect(Math.hypot(placed[a]![0] - placed[b]![0], placed[a]![2] - placed[b]![2])).toBeGreaterThanOrEqual(0.6);
      }
    }
    expect(placed.every((p) => p[1] === 0)).toBe(true);
  });
});
