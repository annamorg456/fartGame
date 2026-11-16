import { describe, expect, it } from 'vitest';
import { buildTimeMap, sanitizeRemap } from '../cameras/timeRemap.ts';
import { createSynthClip } from './clips.ts';
import { planPlayback } from './mixer.ts';

describe('audio plan with a time remap (C3)', () => {
  const map = buildTimeMap(sanitizeRemap([{ id: 's', type: 'slowmo', start: 1, end: 2, speed: 0.25 }], 10));

  it('pitches a scene clip down inside a slow-mo when the pitch follows', () => {
    const c = createSynthClip('a', 'fart.long', 1, 10); // 2.4 s long, starts at the slow-mo start
    const [item] = planPlayback([c], undefined, 0, Infinity, { map, pitch: true });
    expect(item!.when).toBeCloseTo(1);
    expect(item!.rates).toEqual([[0, 0.25], [4, 1]]);
    expect(item!.duration).toBeCloseTo(2.4);
    // 1 s of scene at 0.25 = 4 s, then 1.4 s at normal speed.
    expect(item!.span).toBeCloseTo(5.4);
  });

  it('keeps the speed from the mapped start when the pitch does not follow', () => {
    const c = createSynthClip('a', 'fart.long', 3, 10);
    const [item] = planPlayback([c], undefined, 0, Infinity, { map, pitch: false });
    expect(item!.when).toBeCloseTo(6);
    expect(item!.rates).toBeUndefined();
    expect(item!.duration).toBeCloseTo(2.4);
  });

  it('leaves output-time clips (music) alone', () => {
    const c = { ...createSynthClip('a', 'fart.long', 1.5, 10), timeBase: 'output' as const };
    const [item] = planPlayback([c], undefined, 0, Infinity, { map, pitch: true });
    expect(item!.when).toBeCloseTo(1.5);
    expect(item!.rates).toBeUndefined();
  });

  it('holds a sound silent through a freeze', () => {
    const fmap = buildTimeMap(sanitizeRemap([{ id: 'f', type: 'freeze', at: 1, hold: 1.5 }], 10));
    const c = createSynthClip('a', 'fart.short', 1, 10);
    const [item] = planPlayback([c], undefined, 0, Infinity, { map: fmap, pitch: true });
    expect(item!.when).toBeCloseTo(1);
    expect(item!.rates?.[0]).toEqual([0, 0]);
    expect(item!.rates?.[1]?.[1]).toBe(1);
    expect(item!.gains.filter(([dt]) => dt < 1.4).every(([, g]) => g === 0)).toBe(true);
  });
});
