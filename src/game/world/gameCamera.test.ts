// The free-roam camera (lane LB): the pivot over his shoulder comes in where something is right beside him (a wardrobe
// at his right put the whole lens inside it), and a girl the lens cannot get out of is named so the world hides her.
import { PerspectiveCamera, type Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { GameCamera } from './gameCamera.ts';

/** Facing +Z (yaw 0), his right is −X; he stands at the origin. */
const base = { x: 0, z: 0, moving: false, eye: null };

describe('the free-roam camera', () => {
  it('keeps the lens over his right shoulder in the open', () => {
    const cam = new PerspectiveCamera();
    const c = new GameCamera(0);
    c.apply(cam, 0.016, { ...base, collide: (a: Vector3, b: Vector3) => a.distanceTo(b), bodies: [] });
    expect(cam.position.x).toBeCloseTo(-0.34, 2);
    expect(cam.position.z).toBeLessThan(-2);
    expect(c.inside).toEqual([]);
  });

  it('pulls the pivot in toward his head where a wardrobe is right beside him', () => {
    const cam = new PerspectiveCamera();
    const c = new GameCamera(0);
    // His head to his shoulder: the wardrobe 0.15 m away; behind him: open.
    const collide = (a: Vector3, b: Vector3): number => (a.x === 0 ? Math.min(0.15, a.distanceTo(b)) : a.distanceTo(b));
    c.apply(cam, 0.016, { ...base, collide, bodies: [] });
    expect(cam.position.x).toBeCloseTo(-0.03, 2);
  });

  it('names the girl the lens is inside (a wall behind him, her right behind his shoulder)', () => {
    const cam = new PerspectiveCamera();
    const c = new GameCamera(0);
    const collide = (a: Vector3, b: Vector3): number => (a.x === 0 ? a.distanceTo(b) : 0.9);
    const bodies = [{ id: 'gamekiki0001', x: -0.34, z: -0.5, radius: 0.42, height: 1.8 }, { id: 'gamesoph0001', x: 3, z: 3, radius: 0.42, height: 1.8 }];
    c.apply(cam, 0.016, { ...base, collide, bodies });
    expect(c.inside).toEqual(['gamekiki0001']);
    // She walks on: the lens is clear of her again.
    c.apply(cam, 0.016, { ...base, collide, bodies: [{ ...bodies[0]!, x: 2 }] });
    expect(c.inside).toEqual([]);
  });
});
