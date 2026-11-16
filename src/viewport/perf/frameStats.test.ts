import { describe, expect, it } from 'vitest';
import { FrameRing, summarizeFrames } from './frameStats.ts';

describe('frame stats (B18 perf HUD)', () => {
  it('summarizes average fps, the 99th percentile and the worst frame', () => {
    const times = [...Array<number>(99).fill(10), 40];
    const s = summarizeFrames(times);
    expect(s.frames).toBe(100);
    expect(s.avgMs).toBeCloseTo(10.3, 5);
    expect(s.fps).toBeCloseTo(1000 / 10.3, 5);
    expect(s.p99Ms).toBe(40);
    expect(s.low1Fps).toBe(25);
    expect(s.worstMs).toBe(40);
  });

  it('gives zeros for no frames and ignores invalid times', () => {
    expect(summarizeFrames([])).toEqual({ frames: 0, fps: 0, avgMs: 0, p99Ms: 0, low1Fps: 0, worstMs: 0 });
    expect(summarizeFrames([Number.NaN, -1, 20]).frames).toBe(1);
  });

  it('keeps the last N frames, oldest first', () => {
    const ring = new FrameRing(3);
    for (const t of [1, 2, 3, 4, 5]) ring.push(t);
    expect(ring.values()).toEqual([3, 4, 5]);
    ring.push(Number.POSITIVE_INFINITY);
    expect(ring.values()).toEqual([3, 4, 5]);
    ring.clear();
    expect(ring.summary().frames).toBe(0);
  });
});
