// ANIME1 (SPEC §46.1): character motion as a pure function of scene time.
import { describe, expect, it } from 'vitest';
import { blinkAt } from '../../character/head/blink.ts';
import { sampleLayers } from '../timeline/crossfade.ts';
import type { ClipBlock } from '../timeline/model.ts';
import { clipTime } from './time.ts';

describe('scene-time characters (ANIME1)', () => {
  it('the default clip phase is (t + offset) × speed, wrapped, with no history', () => {
    const loop = { kind: 'loop' as const, duration: 2 };
    expect(clipTime(loop, 3, 1, 0.5)).toBeCloseTo(1.5, 9);
    expect(clipTime(loop, 1.25, 2, 0)).toBeCloseTo(0.5, 9);
    // Scrubbing back and forth gives the same phase at the same t.
    const at = (t: number): number => clipTime(loop, t, 1.3, 0.7);
    const first = at(4.2);
    for (const t of [0, 9, 1.1, 4.2, 3]) at(t);
    expect(at(4.2)).toBe(first);
  });

  it('a blink at t is the same after any scrub history', () => {
    const seed = 123456;
    const times = Array.from({ length: 400 }, (_, i) => i * 0.0125);
    const forward = times.map((t) => blinkAt(seed, t));
    const scrubbed = [...times].reverse().map((t) => blinkAt(seed, t)).reverse();
    expect(scrubbed).toEqual(forward);
    expect(forward.some((v) => v > 0)).toBe(true);
  });

  it('timeline crossfade weights come from the block times alone', () => {
    const blocks: ClipBlock[] = [
      { id: 'a', clipId: 'clip.a', start: 0, length: 2, offset: 0, speed: 1, weight: 1, loop: true, blendIn: 0, blendOut: 0.4 },
      { id: 'b', clipId: 'clip.b', start: 1.6, length: 2, offset: 0, speed: 1, weight: 1, loop: true, blendIn: 0.4, blendOut: 0 },
    ];
    const weights = (t: number): number[] => sampleLayers({ base: blocks }, t, 30, () => 2).map((s) => s.weight);
    const mid = weights(1.8);
    weights(0.1);
    weights(3.5);
    expect(weights(1.8)).toEqual(mid);
    expect(mid.length).toBe(2);
    expect(mid.reduce((a, b) => a + b, 0)).toBeGreaterThan(0.5);
  });
});
