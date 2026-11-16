import { describe, expect, it } from 'vitest';
import { resolveAnimeSettings } from './anime/settings.ts';
import {
  applyOutlinePatch, distanceFactor, isCharacterRole, outlineNdcOffset, outlinePixels, outlineRoleFactor, resolveOutline,
  styleOverridesSchema,
} from './outline.ts';
import { computeOutlineNormals, weldGroups } from './outlineNormals.ts';
import type { StyleRole } from './registry.ts';

/** A unit cube with split normals (24 vertices, 4 per face, each face its own normal), like a hard-edged export. */
function splitCube(): { positions: Float32Array; normals: Float32Array; count: number } {
  const faces: Array<[number, number, number]> = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const positions: number[] = [];
  const normals: number[] = [];
  for (const n of faces) {
    const axis = n.findIndex((v) => v !== 0);
    const others = [0, 1, 2].filter((a) => a !== axis);
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      const p = [0, 0, 0];
      p[axis] = n[axis]! * 0.5;
      p[others[0]!] = u * 0.5;
      p[others[1]!] = v * 0.5;
      positions.push(...p);
      normals.push(...n);
    }
  }
  return { positions: Float32Array.from(positions), normals: Float32Array.from(normals), count: 24 };
}

describe('outline normals (ANIME4, §46.5)', () => {
  it('gives the three vertices of a split-normal cube corner one diagonal normal', () => {
    const cube = splitCube();
    const out = computeOutlineNormals(cube.positions, cube.normals, cube.count);
    for (let i = 0; i < cube.count; i++) {
      const x = cube.positions[i * 3]!, y = cube.positions[i * 3 + 1]!, z = cube.positions[i * 3 + 2]!;
      const expected = [Math.sign(x), Math.sign(y), Math.sign(z)].map((v) => v / Math.sqrt(3));
      expect(out[i * 3]).toBeCloseTo(expected[0]!, 5);
      expect(out[i * 3 + 1]).toBeCloseTo(expected[1]!, 5);
      expect(out[i * 3 + 2]).toBeCloseTo(expected[2]!, 5);
    }
    expect(weldGroups(cube.positions, cube.count).groups).toBe(8);
  });

  it('counts a UV-seam duplicate once (same normal twice adds nothing)', () => {
    // Two coincident vertices with normal +X and one with +Y: the average is the 45° diagonal, not biased to X.
    const positions = Float32Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1]);
    const normals = Float32Array.from([1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]);
    const out = computeOutlineNormals(positions, normals, 4);
    expect(out[0]).toBeCloseTo(Math.SQRT1_2, 5);
    expect(out[1]).toBeCloseTo(Math.SQRT1_2, 5);
    expect(out[9 + 2]).toBeCloseTo(1, 5);
  });

  it('keeps a vertex its own normal when the welded normals cancel (both faces of a thin card)', () => {
    const positions = Float32Array.from([0, 0, 0, 0, 0, 0, 1, 0, 0]);
    const normals = Float32Array.from([0, 0, 1, 0, 0, -1, 0, 0, 1]);
    const out = computeOutlineNormals(positions, normals, 3);
    expect(out[2]).toBeCloseTo(1, 5);
    expect(out[5]).toBeCloseTo(-1, 5);
    expect([...out].every(Number.isFinite)).toBe(true);
  });

  it('falls back to area-weighted face normals without a normal attribute', () => {
    const positions = Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const out = computeOutlineNormals(positions, null, 3, Uint16Array.from([0, 1, 2]));
    expect(out[2]).toBeCloseTo(1, 5);
  });
});

describe('outline thickness (ANIME4, §46.5)', () => {
  it('keeps the same proportion at 1080p, 4K and a viewport of another height', () => {
    const at1080 = outlineNdcOffset([0, 1], 2, 1920, 1080);
    const at4k = outlineNdcOffset([0, 1], 2, 3840, 2160);
    const viewport = outlineNdcOffset([0, 1], 2, 1272, 716);
    expect(at4k[1]).toBeCloseTo(at1080[1], 9);
    expect(viewport[1]).toBeCloseTo(at1080[1], 9);
    // In pixels: 2 px at 1080p, 4 px at 4K (NDC × height / 2).
    expect(at1080[1] * 1080 / 2).toBeCloseTo(2, 9);
    expect(at4k[1] * 2160 / 2).toBeCloseTo(outlinePixels(2, 2160), 9);
    expect(outlinePixels(2, 2160)).toBe(4);
  });

  it('is as wide horizontally as vertically in pixels (aspect corrected) and safe for a normal along the view', () => {
    const [x] = outlineNdcOffset([1, 0], 3, 1920, 1080);
    const [, y] = outlineNdcOffset([0, 1], 3, 1920, 1080);
    expect(x * 1920 / 2).toBeCloseTo(y * 1080 / 2, 9);
    expect(outlineNdcOffset([0, 0], 3, 1920, 1080)).toEqual([0, 0]);
  });

  it('scales with distance between 0.5× and 1.5× around the reference, 1 when off', () => {
    expect(distanceFactor(3, 3, true)).toBe(1);
    expect(distanceFactor(12, 3, true)).toBe(0.5);
    expect(distanceFactor(0.5, 3, true)).toBe(1.5);
    expect(distanceFactor(6, 3, true)).toBe(0.5);
    expect(distanceFactor(4, 3, true)).toBeCloseTo(0.75, 9);
    expect(distanceFactor(12, 3, false)).toBe(1);
    expect(distanceFactor(0, 3, true)).toBe(1);
  });
});

describe('outline resolution (ANIME4, §46.5)', () => {
  const outline = resolveAnimeSettings(undefined).outline;

  it('outlines skin, clothes, hair (× 0.7), props, furniture and blankets; not eyes, mouths, brows, glass, emissive, room', () => {
    const on: StyleRole[] = ['skin', 'garment', 'underlayer', 'hair', 'prop', 'furniture', 'blanket', 'vrm'];
    const off: StyleRole[] = ['eye', 'mouth', 'brow', 'glass', 'emissive', 'room', 'particle', 'backdrop', 'helper'];
    for (const role of on) expect(resolveOutline(role, outline, undefined, 'all', false)).not.toBeNull();
    for (const role of off) expect(resolveOutline(role, outline, undefined, 'all', false)).toBeNull();
    expect(outlineRoleFactor('hair')).toBe(0.7);
    expect(resolveOutline('hair', outline, undefined, 'all', true)?.thicknessPx).toBeCloseTo(outline.thicknessPx * 0.7, 9);
  });

  it('applies the override: off, on (glass and emissive only), thickness × and an own colour', () => {
    expect(resolveOutline('prop', outline, { mode: 'off' }, 'all', false)).toBeNull();
    expect(resolveOutline('glass', outline, { mode: 'on' }, 'all', false)).not.toBeNull();
    expect(resolveOutline('eye', outline, { mode: 'on' }, 'all', true)).toBeNull();
    expect(resolveOutline('skin', outline, { thickness: 2 }, 'all', true)?.thicknessPx).toBeCloseTo(outline.thicknessPx * 2, 9);
    expect(resolveOutline('skin', outline, { color: '#ff0000' }, 'all', true)?.color).toBe('#ff0000');
    // Coloured lines by default (null colour); flat ink when coloured lines are off.
    expect(resolveOutline('skin', outline, undefined, 'all', true)?.color).toBeNull();
    expect(resolveOutline('skin', { ...outline, colored: false }, undefined, 'all', true)?.color).toBe(outline.color);
  });

  it('follows the method and the profile scope', () => {
    expect(resolveOutline('skin', { ...outline, method: 'edges' }, undefined, 'all', true)).toBeNull();
    expect(resolveOutline('skin', { ...outline, method: 'hull' }, undefined, 'all', true)).not.toBeNull();
    expect(resolveOutline('prop', outline, undefined, 'characters', false)).toBeNull();
    expect(resolveOutline('skin', outline, undefined, 'characters', true)).not.toBeNull();
    expect(resolveOutline('skin', outline, undefined, 'off', true)).toBeNull();
    expect(resolveOutline('skin', { ...outline, thicknessPx: 0 }, undefined, 'all', true)).toBeNull();
    expect(isCharacterRole('hair')).toBe(true);
    expect(isCharacterRole('prop')).toBe(false);
  });

  it('stores only what differs from Auto and clears to absent', () => {
    expect(applyOutlinePatch(undefined, { mode: 'auto' })).toBeUndefined();
    expect(applyOutlinePatch(undefined, { thickness: 1 })).toBeUndefined();
    const off = applyOutlinePatch(undefined, { mode: 'off' });
    expect(off).toEqual({ outline: { mode: 'off' } });
    const both = applyOutlinePatch(off, { thickness: 2, color: '#112233' });
    expect(both).toEqual({ outline: { mode: 'off', thickness: 2, color: '#112233' } });
    expect(applyOutlinePatch(both, { color: null })).toEqual({ outline: { mode: 'off', thickness: 2 } });
    expect(applyOutlinePatch(both, null)).toBeUndefined();
    expect(applyOutlinePatch(undefined, { thickness: 99 })?.outline?.thickness).toBe(4);
  });

  it('parses overrides leniently (a bad field is dropped, not the file)', () => {
    const parsed = styleOverridesSchema.parse({ outline: { mode: 'sideways', thickness: 2, color: 'red' } });
    expect(parsed.outline?.thickness).toBe(2);
    expect(parsed.outline?.mode).toBeUndefined();
    expect(parsed.outline?.color).toBeUndefined();
  });
});
