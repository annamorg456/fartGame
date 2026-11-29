// The window views' ring (W1): the four planes meet at the house's corners; their pictures keep their scale.
import { BufferGeometry, DoubleSide, Float32BufferAttribute, Mesh, MeshBasicMaterial, PlaneGeometry, Raycaster, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { closeBackdropRing, stretchPlane } from './backdropRing.ts';

/** A plane like the bake's: `width` along the wall, centred at `at`, facing the house (rotated about y). */
function plane(width: number, at: [number, number, number], yaw: number): Mesh {
  const m = new Mesh(new PlaneGeometry(width, 7), new MeshBasicMaterial());
  m.position.set(...at);
  m.rotation.y = yaw;
  m.updateMatrixWorld(true);
  return m;
}

// The ground floor's as baked: east and west at x ±12 spanning z ±8; north and south at z ∓9.5 spanning x ±12.
const ring = () => ({
  east: plane(16, [12, 1.6, 0], -Math.PI / 2),
  west: plane(16, [-12, 1.6, 0], Math.PI / 2),
  north: plane(24, [0, 1.6, -9.5], 0),
  south: plane(24, [0, 1.6, 9.5], Math.PI),
});

const extent = (m: Mesh, axis: 'x' | 'y' | 'z'): [number, number] => {
  m.geometry.computeBoundingBox();
  const b = m.geometry.boundingBox!.clone().applyMatrix4(m.matrixWorld);
  return [b.min[axis], b.max[axis]];
};

describe('the ring of window views', () => {
  it('stretches each plane along its wall to its neighbours and a little past them', () => {
    const r = ring();
    closeBackdropRing(r);
    expect(extent(r.east, 'z')[0]).toBeCloseTo(-10);
    expect(extent(r.east, 'z')[1]).toBeCloseTo(10);
    expect(extent(r.west, 'z')[1]).toBeCloseTo(10);
    expect(extent(r.north, 'x')[0]).toBeCloseTo(-12.5);
    expect(extent(r.south, 'x')[1]).toBeCloseTo(12.5);
  });

  it('leaves no gap for a grazing look out toward a corner', () => {
    // The landing's east window from the top of the stairs: out through (7.8, 4.5, 3.0), between the two old planes.
    const r = ring();
    const from = new Vector3(5.06, 4.6, -0.51);
    const dir = new Vector3(7.8, 4.5, 3.0).sub(from).normalize();
    const cast = new Raycaster(from, dir);
    const meshes = [r.east, r.west, r.north, r.south];
    for (const m of meshes) (m.material as MeshBasicMaterial).side = DoubleSide;
    expect(cast.intersectObjects(meshes).length).toBe(0);
    closeBackdropRing(r);
    expect(cast.intersectObjects(meshes).length).toBeGreaterThan(0);
  });

  it('carries the texture coordinate on at the same rate (the picture keeps its scale)', () => {
    const m = plane(16, [12, 1.6, 0], -Math.PI / 2);
    stretchPlane(m, 'z', -9.5, 9.5);
    const uv = m.geometry.getAttribute('uv');
    const us = Array.from({ length: uv.count }, (_, i) => uv.getX(i)).sort((a, b) => a - b);
    // 16 m was 0..1: 20 m runs from -2/16 to 1 + 2/16.
    expect(us[0]).toBeCloseTo(-0.125);
    expect(us.at(-1)).toBeCloseTo(1.125);
    // Across the plane (its height) nothing changes.
    const vs = new Set(Array.from({ length: uv.count }, (_, i) => uv.getY(i).toFixed(3)));
    expect([...vs].sort()).toEqual(['0.000', '1.000']);
  });

  it('reaches down and up for a steep look out of an upstairs window', () => {
    // The upper floor's as baked (west at x -3.4, north at z -9.5, their bottoms under 2 m below that floor); the look
    // down and out through Chiara's west window from across her room.
    const up = {
      east: plane(16, [12, 4.55, 0], -Math.PI / 2),
      west: plane(16, [-3.4, 4.55, 0], Math.PI / 2),
      north: plane(16, [4.3, 4.55, -9.5], 0),
      south: plane(16, [4.3, 4.55, 9.5], Math.PI),
    };
    const meshes = Object.values(up);
    for (const m of meshes) (m.material as MeshBasicMaterial).side = DoubleSide;
    const from = new Vector3(1.63, 5.07, 3.8);
    const cast = new Raycaster(from, new Vector3(0.8, 3.85, 1.5).sub(from).normalize());
    expect(cast.intersectObjects(meshes).length).toBe(0);
    closeBackdropRing(up);
    expect(cast.intersectObjects(meshes).length).toBeGreaterThan(0);
    expect(extent(up.west, 'y')[0]).toBeLessThan(1.05 - 6);
  });

  it('pairs each end with the vertex on the same edge whatever the vertex order', () => {
    // A quad along z whose vertices run around it (lo-bottom, hi-top, hi-bottom, lo-top): the first vertex at hi is
    // diagonally across from the first at lo.
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute([12, 0, -8, 12, 7, 8, 12, 0, 8, 12, 7, -8], 3));
    g.setAttribute('uv', new Float32BufferAttribute([0, 0, 1, 1, 1, 0, 0, 1], 2));
    const m = new Mesh(g, new MeshBasicMaterial());
    stretchPlane(m, 'z', -9.5, 9.5);
    const uv = g.getAttribute('uv');
    expect(Array.from({ length: 4 }, (_, i) => +uv.getX(i).toFixed(3))).toEqual([-0.125, 1.125, 1.125, -0.125]);
    expect(Array.from({ length: 4 }, (_, i) => +uv.getY(i).toFixed(3))).toEqual([0, 1, 0, 1]);
  });

  it('stretches the texture coordinates of each plane alone when the four share one set (as the bake merges them)', () => {
    const r = ring();
    const shared = r.east.geometry.getAttribute('uv');
    for (const m of [r.west, r.north, r.south]) m.geometry.setAttribute('uv', shared);
    closeBackdropRing(r);
    const range = (m: Mesh, k: 0 | 1): number => {
      const uv = m.geometry.getAttribute('uv');
      const c = Array.from({ length: uv.count }, (_, i) => uv.getComponent(i, k));
      return Math.max(...c) - Math.min(...c);
    };
    // East: 16 m along the wall became 20 m, 7 m high became 7 + 7 + 8 = 22 m; the north plane: 24 m became 25 m.
    expect(range(r.east, 0)).toBeCloseTo(20 / 16);
    expect(range(r.east, 1)).toBeCloseTo(22 / 7);
    expect(range(r.north, 0)).toBeCloseTo(25 / 24);
    expect(range(r.north, 1)).toBeCloseTo(22 / 7);
  });

  it('never shrinks a plane that already reaches past its neighbours', () => {
    const m = plane(30, [12, 1.6, 0], -Math.PI / 2);
    stretchPlane(m, 'z', -9.5, 9.5);
    expect(extent(m, 'z')[0]).toBeCloseTo(-15);
    expect(extent(m, 'z')[1]).toBeCloseTo(15);
  });
});
