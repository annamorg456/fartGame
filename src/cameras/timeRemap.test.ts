import { describe, expect, it } from 'vitest';
import type { TimeRemapRange } from '../animation/timeline/model.ts';
import {
  buildTimeMap, freezeZoomAt, outputAt, outputDuration, outputPieces, rangeOutput, rateAt, sanitizeRemap, sceneAt, timeMapOf,
} from './timeRemap.ts';

const slow = (id: string, start: number, end: number, speed: number): TimeRemapRange => ({ id, type: 'slowmo', start, end, speed });
const freeze = (id: string, at: number, hold: number, crashZoom?: boolean): TimeRemapRange => ({ id, type: 'freeze', at, hold, crashZoom });
const mapOf = (ranges: TimeRemapRange[], duration = 10) => buildTimeMap(sanitizeRemap(ranges, duration));

describe('time remap', () => {
  it('is the identity without ranges', () => {
    const map = mapOf([]);
    for (const t of [0, 0.5, 3.25, 9]) {
      expect(sceneAt(map, t)).toBe(t);
      expect(outputAt(map, t)).toBe(t);
    }
    expect(outputDuration(map, 5)).toBe(5);
  });

  it('slows a range down and shifts what follows', () => {
    const map = mapOf([slow('a', 2, 3, 0.25)]);
    expect(sceneAt(map, 1)).toBeCloseTo(1);
    expect(sceneAt(map, 2)).toBeCloseTo(2);
    expect(sceneAt(map, 4)).toBeCloseTo(2.5);
    expect(sceneAt(map, 6)).toBeCloseTo(3);
    expect(sceneAt(map, 7)).toBeCloseTo(4);
    expect(rateAt(map, 3)).toBeCloseTo(0.25);
    expect(rateAt(map, 7)).toBe(1);
    expect(outputDuration(map, 5)).toBeCloseTo(8);
    expect(rangeOutput(map, slow('a', 2, 3, 0.25))).toEqual([2, 6]);
  });

  it('holds still during a freeze', () => {
    const map = mapOf([freeze('f', 1, 1.5)]);
    expect(sceneAt(map, 1)).toBeCloseTo(1);
    expect(sceneAt(map, 1.7)).toBeCloseTo(1);
    expect(sceneAt(map, 2.49)).toBeCloseTo(1);
    expect(sceneAt(map, 3.5)).toBeCloseTo(2);
    expect(rateAt(map, 2)).toBe(0);
    expect(outputAt(map, 1, 'first')).toBeCloseTo(1);
    expect(outputAt(map, 1, 'last')).toBeCloseTo(2.5);
    expect(outputDuration(map, 5)).toBeCloseTo(6.5);
  });

  it('is monotone and the inverse round-trips (slow-mo, freeze inside it, freeze after)', () => {
    const map = mapOf([slow('s', 1, 3, 0.5), freeze('f1', 2, 1), freeze('f2', 4, 0.5)]);
    let prev = -1;
    for (let tau = 0; tau <= 12; tau += 0.01) {
      const t = sceneAt(map, tau);
      expect(t).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = t;
    }
    for (let t = 0; t <= 8; t += 0.07) {
      expect(sceneAt(map, outputAt(map, t, 'first'))).toBeCloseTo(t, 6);
      expect(sceneAt(map, outputAt(map, t, 'last'))).toBeCloseTo(t, 6);
    }
    // 1 s normal + (1 s at 0.5 = 2 s) + 1 s hold + (1 s at 0.5 = 2 s) + 1 s + 0.5 s hold.
    expect(outputAt(map, 4, 'last')).toBeCloseTo(7.5);
  });

  it('cleans overlapping slow-mos and clamps speeds and holds', () => {
    const clean = sanitizeRemap([slow('b', 1.5, 4, 0.1), slow('a', 1, 2, 0.5), freeze('f', 20, 99)], 5);
    expect(clean).toEqual([
      { id: 'a', type: 'slowmo', start: 1, end: 2, speed: 0.5 },
      { id: 'b', type: 'slowmo', start: 2, end: 4, speed: 0.25 },
      { id: 'f', type: 'freeze', at: 5, hold: 10 },
    ]);
  });

  it('crash-zooms during a freeze only when asked', () => {
    const ranges = sanitizeRemap([freeze('f', 1, 1.5, true)], 5);
    const map = buildTimeMap(ranges);
    expect(freezeZoomAt(map, ranges, 0.5)).toBe(1);
    expect(freezeZoomAt(map, ranges, 1.05)).toBeGreaterThan(1);
    expect(freezeZoomAt(map, ranges, 2)).toBeCloseTo(2.2);
    expect(freezeZoomAt(map, ranges, 2.6)).toBe(1);
    const plain = sanitizeRemap([freeze('f', 1, 1.5)], 5);
    expect(freezeZoomAt(buildTimeMap(plain), plain, 2)).toBe(1);
  });

  it('splits a scene interval into output pieces with their rates', () => {
    const map = mapOf([slow('s', 1, 2, 0.5)]);
    const pieces = outputPieces(map, 0.5, 2.5);
    expect(pieces.map((p) => p.rate)).toEqual([1, 0.5, 1]);
    expect(pieces[0]).toMatchObject({ t0: 0.5, t1: 1, s0: 0.5 });
    expect(pieces[1]!.t1).toBeCloseTo(3);
    expect(pieces[2]!.t1).toBeCloseTo(3.5);
  });

  it('caches the map per ranges array', () => {
    const tl = { timeRemap: [slow('a', 1, 2, 0.5)], duration: 5 };
    expect(timeMapOf(tl)).toBe(timeMapOf(tl));
  });
});
