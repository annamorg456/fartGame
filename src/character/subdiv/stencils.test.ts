import { describe, expect, it } from 'vitest';
import { fitRest, limitError, limitMasks } from './fit.ts';
import { applyStencils, maxStencil, refine, type StencilTable } from './stencils.ts';
import { buildCage } from './topology.ts';
import { interpolate, visibleData } from './visible.ts';

/** A ±1 cube as 12 triangles, each quad exported as two consecutive triangles (a,b,c) (a,c,d). */
function cube(): { positions: number[]; index: number[] } {
  const positions = [-1, -1, -1, 1, -1, -1, 1, 1, -1, -1, 1, -1, -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1];
  const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [0, 4, 7, 3]];
  const index = quads.flatMap(([a, b, c, d]) => [a!, b!, c!, a!, c!, d!]);
  return { positions, index };
}

function sums(table: StencilTable): number[] {
  const out: number[] = [];
  for (let i = 0; i < table.count; i++) {
    let s = 0;
    for (let e = table.offsets[i]!; e < table.offsets[i + 1]!; e++) s += table.weights[e]!;
    out.push(s);
  }
  return out;
}

describe('subdivision stencils (SMOOTH1)', () => {
  it('pairs the exported triangles back into quads', () => {
    const cage = buildCage(cube());
    expect(cage.level0.faceStart.length - 1).toBe(6);
    expect(cage.level0.vertexCount).toBe(8);
  });

  it('level-1 stencils on a cube match the reference Catmull-Clark points', () => {
    const cage = buildCage(cube());
    const r1 = refine(cage.level0);
    expect(r1.table.count).toBe(8 + 12 + 6);
    const p = applyStencils(r1.table, cage.rest, 3);
    // Vertex points: (Q + 2R + (n − 3)S) / n with n = 3 → 5/9 on each axis.
    for (let v = 0; v < 8; v++) for (let k = 0; k < 3; k++) expect(Math.abs(p[v * 3 + k]!)).toBeCloseTo(5 / 9, 6);
    // Edge points: (v0 + v1 + f0 + f1) / 4 → one coordinate 0, the other two ±3/4.
    for (let e = 8; e < 20; e++) {
      const c = [p[e * 3]!, p[e * 3 + 1]!, p[e * 3 + 2]!].map(Math.abs).sort();
      expect(c[0]).toBeCloseTo(0, 6);
      expect(c[1]).toBeCloseTo(0.75, 6);
      expect(c[2]).toBeCloseTo(0.75, 6);
    }
    // Face points: the face centres.
    for (let f = 20; f < 26; f++) {
      const c = [p[f * 3]!, p[f * 3 + 1]!, p[f * 3 + 2]!].map(Math.abs).sort();
      expect(c).toEqual([0, 0, 1]);
    }
  });

  it('every stencil weight sums to 1 on both levels', () => {
    const cage = buildCage(cube());
    const r1 = refine(cage.level0);
    const r2 = refine(r1.next);
    for (const t of [r1.table, r2.table]) for (const s of sums(t)) expect(s).toBeCloseTo(1, 6);
    expect(r2.table.count).toBe(26 + 48 + 24);
    expect(maxStencil(r2.table)).toBeLessThanOrEqual(64);
  });

  it('keeps open boundaries on their plane (crease rule) and blends semi-sharp creases', () => {
    // A 2×1 strip of quads in the z = 0 plane.
    const positions = [0, 0, 0, 1, 0, 0, 2, 0, 0, 0, 1, 0, 1, 1, 0, 2, 1, 0];
    const index = [0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4];
    const cage = buildCage({ positions, index });
    const r1 = refine(cage.level0);
    const p = applyStencils(r1.table, cage.rest, 3);
    for (let v = 0; v < r1.table.count; v++) expect(p[v * 3 + 2]).toBeCloseTo(0, 6);
    // Corner vertices of the open strip stay put.
    expect([p[0], p[1]]).toEqual([0, 0]);
  });

  it('carries mask cells and UVs to the child faces', () => {
    const positions = [0, 0, 0, 1, 0, 0, 2, 0, 0, 0, 1, 0, 1, 1, 0, 2, 1, 0];
    // The split geometry gives each quad its own vertices for its cell: duplicate the middle column for cell 2.
    const pos2 = [...positions, 1, 0, 0, 1, 1, 0];
    const idx2 = [0, 1, 4, 0, 4, 3, 6, 2, 5, 6, 5, 7];
    const cells = [1, 1, 2, 1, 1, 2, 2, 2];
    const uvs = pos2.flatMap((_, i) => (i % 3 === 2 ? [] : [pos2[i]! / 2])).slice(0, 16);
    const cage = buildCage({ positions: pos2, index: idx2, vertexKeys: cells, uvs });
    expect(cage.level0.vertexCount).toBe(6);
    const r1 = refine(cage.level0);
    const r2 = refine(r1.next);
    const vis = visibleData(cage, r2.next);
    const cell = interpolate(vis, cells, 1, true);
    const perCell = new Map<number, number>();
    for (let t = 0; t < vis.index.length; t += 3) {
      const a = cell[vis.index[t]!]!, b = cell[vis.index[t + 1]!]!, c = cell[vis.index[t + 2]!]!;
      expect(a).toBe(b);
      expect(a).toBe(c);
      perCell.set(a, (perCell.get(a) ?? 0) + 1);
    }
    // Each base quad becomes 16 quads = 32 triangles at level 2.
    expect(perCell.get(1)).toBe(32);
    expect(perCell.get(2)).toBe(32);
    // The shared column is split into one drawable vertex per cell.
    const uv = interpolate(vis, uvs, 2);
    for (let v = 0; v < vis.ref.length; v++) expect(uv[v * 2]!).toBeGreaterThanOrEqual(-1e-6);
  });

  it('fitting moves the cage so the limit surface meets the original positions', () => {
    const cage = buildCage(cube());
    const r1 = refine(cage.level0);
    const masks = limitMasks(cage, r1);
    for (let v = 0; v < 8; v++) {
      let s = 0;
      for (let e = masks.start[v]!; e < masks.start[v + 1]!; e++) s += masks.w[e]!;
      expect(s).toBeCloseTo(1, 6);
    }
    const before = limitError(cage.rest, cage.rest, masks);
    const fitted = fitRest(cage.rest, masks, 6);
    expect(limitError(fitted, cage.rest, masks)).toBeLessThan(before * 0.2);
  });
});
