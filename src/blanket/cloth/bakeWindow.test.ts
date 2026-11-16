// §49.2 (follow-up #45): the cloth bake window (bakeWindow.ts, inputs.ts frameCount / bakeKey) and the value openings
// outside a baked range (release.ts valueOpeningsOutside).
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { blanketEntitySchema } from '../../document/blanketSchema.ts';
import { createBlanket } from '../../document/factory.ts';
import { valueOpenings, valueOpeningsOutside } from '../release.ts';
import type { CoverState } from '../trappedGas.ts';
import { bedSupport } from '../model.ts';
import { bakeFrameOf, bakeRange, bakeStart, bakeTimeOf, inBake } from './bakeWindow.ts';
import { bakeKey, bakeStatic, emptyInputs, frameCount, PARAM_FLOATS } from './inputs.ts';

describe('bake window', () => {
  it('starts at 0 without bakeFrom, as before', () => {
    expect(bakeStart(undefined, 470)).toBe(0);
    expect(bakeStart(0, 470)).toBe(0);
    expect(bakeStart(-3, 470)).toBe(0);
    expect(bakeStart(Number.NaN, 470)).toBe(0);
    // The old range: the first two minutes, both ends included.
    expect(frameCount(12)).toBe(361);
    expect(frameCount(180)).toBe(3601);
    expect(frameCount(180, 0)).toBe(frameCount(180));
  });

  it('snaps to the 30 Hz grid and stays inside the timeline', () => {
    expect(bakeStart(249.01, 470)).toBeCloseTo(249, 9);
    expect(bakeStart(249.02, 470) * 30).toBeCloseTo(7471, 9);
    expect(bakeStart(500, 470)).toBe(470);
  });

  it('covers two minutes from bakeFrom, clipped to the end', () => {
    expect(frameCount(470, 249)).toBe(3601);
    expect(frameCount(470, 400)).toBe(70 * 30 + 1);
    expect(frameCount(470, 470)).toBe(1);
    expect(bakeRange(249, frameCount(470, 249))).toEqual({ from: 249, to: 369 });
  });

  it('indexes frames from the window start and is false outside it', () => {
    const from = 249;
    const frames = frameCount(470, from);
    expect(bakeFrameOf(249, from)).toBe(0);
    expect(bakeFrameOf(250.5, from)).toBeCloseTo(45, 9);
    expect(bakeTimeOf(45, from)).toBeCloseTo(250.5, 9);
    expect(inBake(bakeFrameOf(248.9, from), frames)).toBe(false);
    expect(inBake(bakeFrameOf(249, from), frames)).toBe(true);
    expect(inBake(bakeFrameOf(369, from), frames)).toBe(true);
    expect(inBake(bakeFrameOf(369.05, from), frames)).toBe(false);
    // From 0 it is the old t × 30 indexing.
    expect(bakeFrameOf(10, 0)).toBe(300);
  });

  it('keys the window start into the bake key', () => {
    const statics = bakeStatic(bedSupport('furniture.bed_double'));
    const inputs = emptyInputs(10);
    for (let f = 0; f < 10; f++) inputs.params.set([0.95, 0.4, 0, 0, 0.1], f * PARAM_FLOATS);
    expect(bakeKey(statics, inputs)).toBe(bakeKey(statics, inputs, 0));
    expect(bakeKey(statics, inputs, 249)).not.toBe(bakeKey(statics, inputs, 0));
    expect(bakeKey(statics, inputs, 249)).toBe(bakeKey(statics, inputs, 249));
  });
});

describe('value openings outside the baked range', () => {
  // Side lift left crosses 0.4 at 5 s and 15 s; the cover drops from 0.95 to 0 at 30–30.3 s.
  const state = (t: number): CoverState => ({
    cover: t < 30 ? 0.95 : t > 30.3 ? 0 : 0.95 * (1 - (t - 30) / 0.3),
    sideLiftL: (t > 5 && t < 6) || (t > 15 && t < 16) ? 0.8 : 0,
    sideLiftR: 0,
  });

  it('finds the openings before and after the window, none inside', () => {
    const out = valueOpeningsOutside(state, { from: 10, to: 20 }, 40);
    expect(out.map((o) => o.cause).sort()).toEqual(['cover', 'lift-l']);
    expect(out.find((o) => o.cause === 'lift-l')!.t).toBeGreaterThanOrEqual(5);
    expect(out.find((o) => o.cause === 'lift-l')!.t).toBeLessThan(5.1);
    const cover = out.find((o) => o.cause === 'cover')!;
    expect(cover.side).toBe('head');
    expect(cover.t).toBeGreaterThan(30);
    expect(cover.t).toBeLessThan(30.3);
  });

  it('adds nothing when the bake covers the whole timeline (to within a frame of the end)', () => {
    expect(valueOpeningsOutside(state, { from: 0, to: 40 }, 40)).toEqual([]);
    expect(valueOpeningsOutside(state, { from: 0, to: 39.99 }, 40)).toEqual([]);
    // Without a bake the whole timeline is derived (the old fallback).
    expect(valueOpenings(state, 0, 40)).toHaveLength(3);
  });
});

describe('schema', () => {
  const vec3 = z.tuple([z.number(), z.number(), z.number()]);
  const schema = blanketEntitySchema(z.object({ position: vec3, rotationDeg: vec3, scale: vec3 }));

  it('loads blankets without the new fields unchanged and keeps them when set', () => {
    const plain = createBlanket('b1', 'bed1');
    expect(schema.parse(plain)).toEqual(plain);
    const film = { ...plain, bakeFrom: 249, cutaway: 0.75, cutawaySide: 'r' as const };
    expect(schema.parse(film)).toEqual(film);
    expect(() => schema.parse({ ...plain, cutaway: 1.5 })).toThrow();
    expect(() => schema.parse({ ...plain, cutawaySide: 'head' })).toThrow();
    expect(() => schema.parse({ ...plain, bakeFrom: -1 })).toThrow();
  });
});
