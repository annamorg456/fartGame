// The free-roam camera (lane LB): the pivot over his shoulder comes in where something is right beside him (a wardrobe
// at his right put the whole lens inside it), the lens comes in front of a girl walking between it and him, and a girl
// it cannot get clear of is named so the world hides her.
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
    expect(c.blocking).toEqual([]);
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
    expect(c.blocking).toEqual(['gamekiki0001']);
    // She walks on: the lens is clear of her again.
    c.apply(cam, 0.016, { ...base, collide, bodies: [{ ...bodies[0]!, x: 2 }] });
    expect(c.blocking).toEqual([]);
  });

  it('comes in front of a girl walking between the lens and him', () => {
    const cam = new PerspectiveCamera();
    const c = new GameCamera(0);
    const collide = (a: Vector3, b: Vector3): number => a.distanceTo(b);
    // The lens wants 2.3 m behind his shoulder (z about −2.2); she crosses 1 m behind him, hiding his back.
    c.apply(cam, 0.016, { ...base, collide, bodies: [{ id: 'gamesoph0001', x: -0.3, z: -1, radius: 0.42, height: 1.8 }] });
    expect(cam.position.z).toBeGreaterThan(-1 + 0.28);
    expect(c.blocking).toEqual([]);
  });

  it('keeps the lens inside his room where the collision meshes miss a wall', () => {
    const cam = new PerspectiveCamera();
    const c = new GameCamera(0);
    // Nothing hit by the rays; his room's back wall (south of him here: −Z) 1.2 m behind him.
    const rooms = [[-2, -1.2, 2, 2], [-2, -4, 2, -1.32]];
    c.apply(cam, 0.016, { ...base, collide: (a: Vector3, b: Vector3) => a.distanceTo(b), bodies: [], rooms });
    expect(cam.position.z).toBeGreaterThanOrEqual(-1.2 + 0.15 - 1e-6);
    expect(cam.position.z).toBeLessThan(-0.9);
  });

  it('follows him upstairs: the same framing over a raised floor, a girl there still in the way', () => {
    const cam = new PerspectiveCamera();
    const c = new GameCamera(0);
    const collide = (a: Vector3, b: Vector3): number => a.distanceTo(b);
    c.apply(cam, 0.016, { ...base, collide, bodies: [], floorY: 2.95 });
    expect(cam.position.x).toBeCloseTo(-0.34, 2);
    expect(cam.position.y).toBeGreaterThan(2.95 + 1.5);
    c.apply(cam, 0.016, { ...base, collide, bodies: [{ id: 'gamesoph0001', x: -0.34, z: -0.2, radius: 0.42, height: 1.8 }], floorY: 2.95 });
    expect(c.blocking).toEqual(['gamesoph0001']);
  });

  it('keeps the lens under the ceiling where the rays find none (the stairwell)', () => {
    const cam = new PerspectiveCamera();
    const c = new GameCamera(0);
    // Looking down from high: the lens wants to rise well over 2.7 m.
    c.turn(0, 2000);
    c.apply(cam, 0.016, { ...base, collide: (a: Vector3, b: Vector3) => a.distanceTo(b), bodies: [], ceiling: 2.7 });
    expect(cam.position.y).toBeLessThanOrEqual(2.7 - 0.18 + 1e-6);
    c.apply(cam, 0.016, { ...base, collide: (a: Vector3, b: Vector3) => a.distanceTo(b), bodies: [], floorY: 2.95, ceiling: 2.7 });
    expect(cam.position.y).toBeLessThanOrEqual(2.95 + 2.7 - 0.18 + 1e-6);
    expect(cam.position.y).toBeGreaterThan(2.95 + 1.5);
  });

  it('comes in front of a thin pole beside the line to the lens (a coat rack the middle ray slips past)', () => {
    const cam = new PerspectiveCamera();
    const c = new GameCamera(0);
    // Only a ray ending to one side of the lens (x about -0.48: his right is -X) meets the pole, 1.2 m out.
    const collide = (a: Vector3, b: Vector3): number => (b.x < -0.45 ? Math.min(1.2, a.distanceTo(b)) : a.distanceTo(b));
    c.apply(cam, 0.016, { ...base, collide, bodies: [] });
    expect(cam.position.distanceTo({ x: -0.34, y: 1.5, z: 0 } as Vector3)).toBeLessThanOrEqual(1.0 + 1e-6);
  });

  it('comes in front of a pole the room\'s edge stops the lens at', () => {
    const cam = new PerspectiveCamera();
    const c = new GameCamera(0);
    // The rays meet nothing; his room's back wall stops the lens 1.6 m behind him, where a pole stands in the corner.
    const room = (p: Vector3): boolean => Math.hypot(p.x + 0.34, p.z + 1.6) > 0.25;
    const rooms = [[-2, -1.75, 2, 2]];
    c.apply(cam, 0.016, { ...base, collide: (a: Vector3, b: Vector3) => a.distanceTo(b), bodies: [], rooms, room });
    expect(Math.hypot(cam.position.x + 0.34, cam.position.z + 1.6)).toBeGreaterThan(0.25);
    expect(cam.position.z).toBeGreaterThan(-1.6);
  });

  it('hides a girl right at his shoulder (no room in front of her)', () => {
    const cam = new PerspectiveCamera();
    const c = new GameCamera(0);
    c.apply(cam, 0.016, { ...base, collide: (a: Vector3, b: Vector3) => a.distanceTo(b), bodies: [{ id: 'gamesoph0001', x: -0.34, z: -0.2, radius: 0.42, height: 1.8 }] });
    expect(c.blocking).toEqual(['gamesoph0001']);
  });
});
