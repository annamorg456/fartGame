// The free-roam culling through openings (W1): a room is drawn when the lens sees it through a doorway or the stairwell.
import { Matrix4, PerspectiveCamera } from 'three';
import { describe, expect, it } from 'vitest';
import { holePortal, openingPortals, visibleRooms } from './portals.ts';

// A [0..4] and B [4.12..8] side by side with a doorway in A's east wall; C south of A with none; U over A (upstairs).
const rooms = [
  { id: 'A', rect: [0, 0, 4, 4] as const, y: 0, level: 0 },
  { id: 'B', rect: [4.12, 0, 8, 4] as const, y: 0, level: 0 },
  { id: 'C', rect: [0, 4.12, 4, 8] as const, y: 0, level: 0 },
  { id: 'U', rect: [0, 0, 4, 4] as const, y: 2.95, level: 1 },
];
const portals = [
  ...openingPortals(rooms, [{ wall: 'east', rect: [4, 1.5, 4.12, 2.5] }], 0),
  holePortal('A', 'U', [1, 1, 2, 2], 2.7, 2.95),
];

function view(at: [number, number, number], look: [number, number, number]): Matrix4 {
  const cam = new PerspectiveCamera(60, 16 / 9, 0.05, 100);
  cam.position.set(...at);
  cam.lookAt(...look);
  cam.updateMatrixWorld();
  return new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
}

describe('the rooms the lens sees', () => {
  it('finds the doorway between the two rooms and nothing where there is none', () => {
    expect(portals.filter((p) => p.corners.length === 4).map((p) => [p.a, p.b].sort())).toEqual([['A', 'B']]);
  });

  it('draws the room behind a doorway the lens looks at, not one behind a wall', () => {
    const seen = visibleRooms('A', portals, view([1, 1.5, 2], [6, 1.2, 2]), new Set(['A', 'B', 'C']));
    expect([...seen].sort()).toEqual(['A', 'B']);
  });

  it('does not draw the room behind a doorway at the lens\'s back', () => {
    const seen = visibleRooms('A', portals, view([3, 1.5, 2], [-5, 1.5, 2]), new Set(['A', 'B', 'C']));
    expect([...seen]).toEqual(['A']);
  });

  it('draws the floor above through the stairwell when the lens looks up at it, only where it is allowed', () => {
    const up = view([3, 1.5, 3], [1.5, 2.8, 1.5]);
    expect(visibleRooms('A', portals, up, new Set(['A', 'B', 'U'])).has('U')).toBe(true);
    expect(visibleRooms('A', portals, up, new Set(['A', 'B'])).has('U')).toBe(false);
    // From upstairs looking down the hole: the room below.
    expect(visibleRooms('U', portals, view([3, 4.6, 3], [1.5, 2.0, 1.5]), new Set(['A', 'U'])).has('A')).toBe(true);
  });

  it('counts a doorway the lens stands in as seen', () => {
    // The lens right in the doorway's plane, looking along the wall: part of it behind, part in front.
    const seen = visibleRooms('A', portals, view([4.06, 1.5, 1.6], [4.06, 1.5, -3]), new Set(['A', 'B']));
    expect(seen.has('B')).toBe(true);
  });
});
