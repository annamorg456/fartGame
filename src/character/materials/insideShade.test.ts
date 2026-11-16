import { describe, expect, it } from 'vitest';
import { buildCage, edgeKey } from '../subdiv/topology.ts';
import { INSIDE_SHADE, insideShade } from './fabricDetail.ts';

describe('garment inside shading (CLOTH2)', () => {
  const red: [number, number, number] = [0.8, 0.1, 0.1];

  it('leaves the outer fabric unchanged', () => {
    expect(insideShade(red, 0, true)).toEqual(red);
  });

  it('darkens and desaturates the inner surface', () => {
    const inside = insideShade(red, 1, true);
    const l = 0.2126 * 0.8 + 0.7152 * 0.1 + 0.0722 * 0.1;
    expect(inside[0]).toBeCloseTo((l + (0.8 - l) * INSIDE_SHADE.saturation) * INSIDE_SHADE.value, 6);
    expect(inside[0]).toBeLessThan(red[0]);
    // less saturated: the channels are closer together than before
    expect(inside[0] - inside[1]).toBeLessThan(red[0] - red[1]);
  });

  it('treats back faces of the outer fabric as the inside, except pieces marked −1', () => {
    expect(insideShade(red, 0, false)).toEqual(insideShade(red, 1, true));
    expect(insideShade(red, -1, false)).toEqual(red);
  });

  it('highlights the rolled edge between outside and inside', () => {
    const edge = insideShade([0.5, 0.5, 0.5], 0.5, true);
    expect(edge[0]).toBeCloseTo(0.5 * (1 + INSIDE_SHADE.edge), 6);
  });

  it('keeps values bounded (SPEC §34.7)', () => {
    for (const v of [-1, 0, 0.25, 0.5, 0.75, 1]) for (const c of insideShade([1, 1, 1], v, v > 0.3)) expect(c).toBeLessThanOrEqual(1 + INSIDE_SHADE.edge);
  });
});

describe('crease tags (CLOTH2)', () => {
  // Two quads sharing the edge 1–4 (as triangles): a strip 0-1-2 / 3-4-5.
  const positions = [0, 0, 0, 1, 0, 0, 2, 0, 0, 0, 1, 0, 1, 1, 0, 2, 1, 0];
  const index = [0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4];

  it('creases an edge whose two ends are tagged, with the smaller value', () => {
    const crease = [0, 1, 0, 0, 0.5, 0];
    const cage = buildCage({ positions, index, crease });
    const a = cage.weld[1]!, b = cage.weld[4]!;
    expect(cage.level0.sharp.get(edgeKey(a, b))).toBeCloseTo(0.5, 6);
  });

  it('adds no crease without tags', () => {
    const cage = buildCage({ positions, index });
    expect(cage.level0.sharp.size).toBe(0);
  });
});
