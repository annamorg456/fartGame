import { describe, expect, it } from 'vitest';
import { STENCIL_ROOM, STENCIL_WINDOW } from '../rooms/roomRuntime.ts';
import { editorProfile, INTERACTION_EDGE_SCALE } from '../quality/editor.ts';
import { renderProfile } from '../quality/render.ts';
import { applyRungs, EDGE_RUNG_SCALE, rungById } from '../quality/rungs.ts';
import { QUALITY_PRESETS } from '../export/quality.ts';
import { resolveAnimeSettings } from './anime/settings.ts';
import {
  EDGE_DEPTH_BASE, EDGE_NORMAL_BASE, edgeDirections, edgeOpacity, edgeRadius, edgeStrength, edgeTargetSize, edgeThresholds, pairEdge, pixelAngle,
  resolveEdgeScope, writesRoomStencil,
} from './edges.ts';

/** About 1/1000 rad per pixel (a 50° lens on a 1080-pixel buffer). */
const ANGLE = pixelAngle(1 / Math.tan((25 * Math.PI) / 180), 1080);
const T = edgeThresholds(1, 1);
const R = 1.5;

/** Depths at −r, 0, +r along a surface whose reciprocal depth changes by `slope` (relative, per pixel) on each side. */
function kink(zc: number, slopeLeft: number, slopeRight: number, r = R): [number, number, number] {
  const wc = 1 / zc;
  return [1 / (wc - wc * slopeLeft * r), zc, 1 / (wc + wc * slopeRight * r)];
}

describe('edge kernel on synthetic depth (ANIME5, §46.5)', () => {
  it('draws no line on a plane, however grazing (the reciprocal depth is linear on screen)', () => {
    for (const tan of [0, 1, 5.7, 19]) {
      const [zb, zc, za] = kink(3, ANGLE * tan, ANGLE * tan);
      expect(pairEdge(zc, za, zb, T, R, ANGLE)).toBeCloseTo(0, 6);
    }
  });

  it('draws a step line on the near side only (a character 3 m away in front of a wall at 4 m)', () => {
    expect(pairEdge(3, 4, 3, T, R, ANGLE)).toBe(1);
    expect(pairEdge(4, 3, 4, T, R, ANGLE)).toBe(0);
    // Against the background (far plane): the object side gets the line, the background none.
    expect(pairEdge(3, 1000, 3, T, R, ANGLE)).toBe(1);
  });

  it('ignores depth steps below the threshold and raises lines with the sensitivity', () => {
    const small = 3 * (1 + EDGE_DEPTH_BASE * 0.5);
    expect(pairEdge(3, small, 3, T, R, ANGLE)).toBe(0);
    expect(pairEdge(3, small, 3, edgeThresholds(4, 1), R, ANGLE)).toBe(1);
  });

  it('draws a crease where the slope changes (a room corner) and not on a gentle curve', () => {
    const corner = kink(3, ANGLE * Math.tan(-0.5), ANGLE * Math.tan(0.8));
    expect(pairEdge(corner[1], corner[2], corner[0], T, R, ANGLE)).toBe(1);
    const gentle = kink(3, ANGLE * 0.2, ANGLE * 0.3);
    expect(pairEdge(gentle[1], gentle[2], gentle[0], T, R, ANGLE)).toBe(0);
    // The crease measure is the slope change, whatever the line radius.
    const wide = kink(3, ANGLE * Math.tan(-0.5), ANGLE * Math.tan(0.8), 4);
    expect(pairEdge(wide[1], wide[2], wide[0], T, 4, ANGLE)).toBe(1);
  });

  it('turns a kind of line off at sensitivity 0', () => {
    const off = edgeThresholds(0, 0);
    expect(off).toEqual({ depth: Infinity, normal: Infinity });
    expect(pairEdge(3, 4, 3, off, R, ANGLE)).toBe(0);
    expect(edgeThresholds(2, 2)).toEqual({ depth: EDGE_DEPTH_BASE / 2, normal: EDGE_NORMAL_BASE / 2 });
  });

  it('takes the strongest pair; renders sample 8 directions, the editor 4', () => {
    expect(edgeStrength(3, [[3, 3], [4, 3]], T, R, ANGLE)).toBe(1);
    expect(edgeStrength(3, [[3, 3]], T, R, ANGLE)).toBe(0);
    expect(edgeDirections(false)).toHaveLength(4);
    expect(edgeDirections(true)).toHaveLength(8);
    for (const [x, y] of edgeDirections(true)) expect(Math.hypot(x, y)).toBeCloseTo(1, 5);
  });
});

describe('edge thickness and targets (ANIME5)', () => {
  it('scales the radius with the buffer height like the hull lines (px at 1080p), in whole pixels, at least 1', () => {
    expect(edgeRadius(2, 1080)).toBe(2);
    expect(edgeRadius(1.5, 2160)).toBe(3);
    expect(edgeRadius(1.5, 749)).toBe(1);
    expect(edgeRadius(1.5, 360)).toBe(1);
    expect(edgeRadius(0, 1080)).toBe(1);
  });

  it('fades lines thinner than a pixel and draws none at thickness 0', () => {
    expect(edgeOpacity(1.5, 1080)).toBe(1);
    expect(edgeOpacity(1.5, 360)).toBeCloseTo(0.5);
    expect(edgeOpacity(0, 1080)).toBe(0);
  });

  it('keeps a slanted plane free of lines at whole-texel radii (a symmetric pair)', () => {
    for (const r of [1, 2, 3]) {
      const [zb, zc, za] = kink(3, ANGLE * 2, ANGLE * 2, r);
      expect(pairEdge(zc, za, zb, T, r, ANGLE)).toBeCloseTo(0, 6);
    }
  });

  it('sizes the detection target by the profile scale (never above the buffer, never empty)', () => {
    expect(edgeTargetSize(1272, 749, 1)).toEqual([1272, 749]);
    expect(edgeTargetSize(1272, 749, 0.75)).toEqual([954, 562]);
    expect(edgeTargetSize(1272, 749, 2)).toEqual([1272, 749]);
    expect(edgeTargetSize(1272, 749, 0)).toEqual([1272, 749]);
    expect(edgeTargetSize(1, 1, 0.5)).toEqual([1, 1]);
  });
});

describe('edge scope and the room stencil bit (ANIME5)', () => {
  it('resolves the scope from the method: Hull none, Edges everything, Both the setting (Room only by default)', () => {
    const outline = resolveAnimeSettings(undefined).outline;
    expect(outline.method).toBe('both');
    expect(resolveEdgeScope(outline)).toBe('room');
    expect(resolveEdgeScope({ ...outline, edges: { ...outline.edges, scope: 'all' } })).toBe('all');
    expect(resolveEdgeScope({ ...outline, method: 'edges' })).toBe('all');
    expect(resolveEdgeScope({ ...outline, method: 'hull' })).toBe('off');
  });

  it('lets the room shell and room-owned props mark the room bit, clear of the window bit', () => {
    expect(writesRoomStencil('room')).toBe(true);
    expect(writesRoomStencil('furniture')).toBe(true);
    for (const role of ['skin', 'hair', 'garment', 'prop', 'blanket', 'glass', 'particle'] as const) expect(writesRoomStencil(role)).toBe(false);
    expect(STENCIL_ROOM & STENCIL_WINDOW).toBe(0);
  });
});

describe('anime edge profile fields (ANIME5, §45.1, §45.9)', () => {
  const view = { mode: 'preview', finalQuality: 'high', style: 'anime' } as const;

  it('renders detect at full scale with the fine kernel; the editor uses the 4-direction kernel', () => {
    const render = renderProfile(QUALITY_PRESETS.high, 'anime');
    expect(render.animeEdgeScale).toBe(1);
    expect(render.animeEdgeNormals).toBe('buffer');
    const idle = editorProfile(view, 'idle', 0);
    expect(idle.animeEdgeScale).toBe(1);
    expect(idle.animeEdgeNormals).toBe('depth');
  });

  it('lowers the detection scale while interacting and under the rung (the rung wins while interacting)', () => {
    expect(editorProfile(view, 'interacting', 0).animeEdgeScale).toBe(INTERACTION_EDGE_SCALE);
    expect(editorProfile(view, 'interacting', ['edges-low']).animeEdgeScale).toBe(EDGE_RUNG_SCALE);
    expect(editorProfile(view, 'idle', ['edges-low']).animeEdgeScale).toBe(EDGE_RUNG_SCALE);
    const standard = editorProfile({ ...view, style: 'standard' }, 'idle', 0);
    expect(applyRungs(standard, ['edges-low']).animeEdgeScale).toBe(1);
    expect(rungById('edges-low')?.relieves).toBe('gpu');
  });
});
