import { BufferAttribute, BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { maskedIndex, triangleCells } from './maskIndex.ts';
import { triangleCells as garmentTriangleCells } from './cells.ts';
import { splitByTriangleCell } from './maskSplit.ts';

// A strip of 4 triangles over 6 vertices: v0..v2 in cell 1 (covered), v3..v5 in cell 0.
//   0 - 1 - 2
//   |  \|  \|
//   3 - 4 - 5     (plus one fully covered triangle 0,1,2 reused)
const index = [0, 1, 2, 0, 3, 1, 1, 3, 4, 1, 4, 5];
const cells = [1, 1, 1, 0, 0, 0];

describe('maskedIndex', () => {
  it('hides only triangles whose three vertices are all hidden', () => {
    expect(Array.from(maskedIndex(index, cells, new Set([1])))).toEqual([0, 3, 1, 1, 3, 4, 1, 4, 5]);
    expect(maskedIndex(index, cells, new Set()).length).toBe(index.length);
  });
});

describe('triangleCells', () => {
  it('marks mixed triangles as border (0)', () => {
    expect(Array.from(triangleCells(index, cells))).toEqual([1, 0, 0, 0]);
  });
});

describe('splitByTriangleCell', () => {
  it('duplicates vertices on cell borders and keeps morphs aligned', () => {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(Array.from({ length: 18 }, (_, i) => i)), 3));
    geometry.setAttribute('_maskcell', new BufferAttribute(new Uint16Array(cells), 1));
    geometry.morphAttributes.position = [new BufferAttribute(new Float32Array(Array.from({ length: 18 }, (_, i) => -i)), 3)];
    geometry.setIndex(index);
    const split = splitByTriangleCell(geometry, '_maskcell');
    const position = split.getAttribute('position');
    const cell = split.getAttribute('maskCell');
    const morph = split.morphAttributes.position![0]!;
    const splitIndex = split.getIndex()!;
    // Every triangle's vertices share one cell, and the hidden-cell triangle count matches maskedIndex.
    let hiddenTriangles = 0;
    for (let t = 0; t < splitIndex.count; t += 3) {
      const c = [0, 1, 2].map((k) => cell.getX(splitIndex.getX(t + k)));
      expect(new Set(c).size).toBe(1);
      if (c[0] === 1) hiddenTriangles++;
    }
    expect(hiddenTriangles).toBe((index.length - maskedIndex(index, cells, new Set([1])).length) / 3);
    // Vertices 0 and 1 belong to both cells, so they are duplicated: 6 + 2 = 8 vertices.
    expect(position.count).toBe(8);
    for (let v = 0; v < position.count; v++) expect(morph.getX(v)).toBe(-position.getX(v));
  });
});

describe('triangleCells with garment sets (B7)', () => {
  // Vertices: 0,1 hidden by A and B (cell 1); 2 hidden by A only (cell 2); 3 by nothing (cell 0).
  const quad = [0, 1, 2, 1, 2, 3, 0, 1, 1];
  const vertexCells = [1, 1, 2, 0];
  const owners = new Map([['A', [1, 2]], ['B', [1]]]);

  it('gives a triangle the intersection of its vertices garment sets', () => {
    const result = garmentTriangleCells(quad, vertexCells, owners);
    // Triangle 0: {A,B} ∩ {A,B} ∩ {A} = {A} = cell 2. Triangle 1: ∩ {} = cell 0. Triangle 2: all cell 1.
    expect(Array.from(result.triangles)).toEqual([2, 0, 1]);
    expect(result.hides.get('A')).toEqual([1, 2]);
    expect(result.hides.get('B')).toEqual([1]);
    expect(result.count).toBe(3);
  });

  it('appends a runtime cell for an intersection no vertex has', () => {
    // Vertex 0: {A,B} (cell 1), vertex 1: {B,C} (cell 2), vertex 2: {B} would be new.
    const result = garmentTriangleCells([0, 1, 0], [1, 2, 1], new Map([['A', [1]], ['B', [1, 2]], ['C', [2]]]));
    expect(result.triangles[0]).toBe(3);
    expect(result.hides.get('B')).toEqual([1, 2, 3]);
    expect(result.hides.get('A')).toEqual([1]);
    expect(result.count).toBe(4);
  });
});
