import { describe, expect, it } from 'vitest';
import { MARKER_CLEAR, markerSpot, type WalkGrid } from './tutorialPlace.ts';

/** Open floor inside a box, with a wall at z > `wall` (nothing walkable past it). */
function room(wall = 99): WalkGrid {
  const walkable = (x: number, z: number): boolean => Math.abs(x) < 5 && Math.abs(z) < 5 && z < wall;
  return {
    walkable,
    clearLine: (a, b) => {
      for (let k = 0; k <= 20; k++) if (!walkable(a.x + (b.x - a.x) * (k / 20), a.z + (b.z - a.z) * (k / 20))) return false;
      return true;
    },
  };
}

describe('the floor marker spot', () => {
  it('goes straight ahead along the camera when the way is clear', () => {
    const p = markerSpot({ x: 0, z: 0 }, 0, room(), [])!;
    expect(p.x).toBeCloseTo(0);
    expect(p.z).toBeCloseTo(2.6);
  });

  it('turns aside when a wall is ahead, and stays on walkable ground in a straight line', () => {
    const grid = room(1);
    const p = markerSpot({ x: 0, z: 0 }, 0, grid, [])!;
    expect(p).not.toBeNull();
    expect(grid.walkable(p.x, p.z)).toBe(true);
    expect(grid.clearLine({ x: 0, z: 0 }, p)).toBe(true);
    expect(Math.hypot(p.x, p.z)).toBeGreaterThan(1.5);
  });

  it('keeps clear of her', () => {
    const her = { x: 0, z: 2.6 };
    const p = markerSpot({ x: 0, z: 0 }, 0, room(), [her])!;
    expect(Math.hypot(p.x - her.x, p.z - her.z)).toBeGreaterThanOrEqual(MARKER_CLEAR);
  });

  it('gives up (null) when nothing around is walkable', () => {
    const none: WalkGrid = { walkable: () => false, clearLine: () => false };
    expect(markerSpot({ x: 0, z: 0 }, 0, none, [])).toBeNull();
  });
});
