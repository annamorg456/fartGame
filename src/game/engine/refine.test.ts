import { BoxGeometry, Matrix4, PlaneGeometry, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { refine } from './refine.ts';

describe('refine', () => {
  it('cuts every long edge and keeps the surface', () => {
    const g = refine(new PlaneGeometry(1, 0.6), new Matrix4(), 0.06);
    const p = g.getAttribute('position');
    const ix = g.getIndex()!;
    const a = new Vector3();
    const b = new Vector3();
    const c = new Vector3();
    let area = 0;
    for (let i = 0; i < ix.count; i += 3) {
      a.fromBufferAttribute(p, ix.getX(i));
      b.fromBufferAttribute(p, ix.getX(i + 1));
      c.fromBufferAttribute(p, ix.getX(i + 2));
      expect(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a))).toBeLessThanOrEqual(0.0601);
      area += b.clone().sub(a).cross(c.clone().sub(a)).length() / 2;
    }
    expect(area).toBeCloseTo(0.6, 5);
  });
  it('leaves no cracks: every edge of a closed box has two triangles', () => {
    const g = refine(new BoxGeometry(0.4, 0.2, 0.3), new Matrix4(), 0.07);
    const p = g.getAttribute('position');
    const ix = g.getIndex()!;
    const key = (i: number): string => [p.getX(i), p.getY(i), p.getZ(i)].map((v) => Math.round(v * 1e5)).join();
    const edges = new Map<string, number>();
    for (let i = 0; i < ix.count; i += 3) for (let k = 0; k < 3; k++) {
      const e = [key(ix.getX(i + k)), key(ix.getX(i + ((k + 1) % 3)))].sort().join('|');
      edges.set(e, (edges.get(e) ?? 0) + 1);
    }
    expect([...edges.values()].every((n) => n === 2)).toBe(true);
  });
  it('measures in the world: a small piece shown large is cut finer', () => {
    const g = new PlaneGeometry(0.04, 0.04);
    expect(refine(g, new Matrix4(), 0.06).getIndex()!.count).toBe(6);
    expect(refine(g, new Matrix4().makeScale(10, 10, 10), 0.06).getIndex()!.count).toBeGreaterThan(100);
  });
});
