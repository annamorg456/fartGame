import { describe, expect, it } from 'vitest';
import { NavGrid, passage, pathLength } from './nav.ts';

// Two rooms side by side (x 0–4 and x 4.12–8, z 0–3) joined by a doorway in the shared wall, a table in the left room.
const LEFT = [0, 0, 4, 3] as const;
const RIGHT = [4.12, 0, 8, 3] as const;
const DOOR = { wall: 'east' as const, rect: [4, 1.0, 4.12, 1.9] as const };
const TABLE = [1.5, 1.0, 2.5, 2.0] as const;
const grid = new NavGrid({ rooms: [LEFT, RIGHT], openings: [DOOR], obstacles: [TABLE], radius: 0.25 });

describe('NavGrid', () => {
  it('keeps the body away from walls and furniture', () => {
    expect(grid.walkable(1, 0.5)).toBe(true);
    expect(grid.walkable(0.1, 0.5)).toBe(false);
    expect(grid.walkable(2, 1.5)).toBe(false);
    expect(grid.walkable(1.3, 1.5)).toBe(false);
    expect(grid.walkable(1.1, 1.5)).toBe(true);
    // Inside the wall between the rooms, away from the door.
    expect(grid.walkable(4.06, 0.5)).toBe(false);
  });

  it('opens the doorway as a passage between the rooms', () => {
    expect(grid.walkable(4.06, 1.45)).toBe(true);
    const p = passage(DOOR, 0.25);
    expect(p[1]).toBeCloseTo(1.25);
    expect(p[3]).toBeCloseTo(1.65);
  });

  it('slides along a wall instead of stopping', () => {
    const end = grid.slide(1, 0.4, 0.5, -0.5);
    expect(end.x).toBeGreaterThan(1.3);
    expect(end.z).toBeGreaterThanOrEqual(0.25);
  });

  it('never tunnels through a wall on a long step', () => {
    const end = grid.slide(3.6, 0.5, 2.0, 0);
    expect(end.x).toBeLessThan(4);
  });

  it('finds a path through the doorway around the table', () => {
    const path = grid.findPath({ x: 1.0, z: 1.5 }, { x: 6.5, z: 2.5 });
    expect(path).not.toBeNull();
    const pts = path!;
    expect(pts.at(-1)!.x).toBeCloseTo(6.5, 1);
    // Every leg is a clear line, and the path goes through the door.
    let prev = { x: 1.0, z: 1.5 };
    for (const p of pts) {
      expect(grid.clearLine(prev, p)).toBe(true);
      prev = p;
    }
    expect(pts.some((p) => p.z > 1.2 && p.z < 1.7 && p.x > 3.5 && p.x < 4.7)).toBe(true);
    expect(pts.length).toBeLessThan(6);
    expect(pathLength({ x: 1.0, z: 1.5 }, pts)).toBeLessThan(8);
  });

  it('moves a blocked target to the nearest free spot', () => {
    const p = grid.nearestWalkable(2, 1.5);
    expect(p).not.toBeNull();
    expect(grid.walkable(p!.x, p!.z)).toBe(true);
  });
});
