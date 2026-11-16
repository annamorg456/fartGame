import { describe, expect, it } from 'vitest';
import type { ClipBlock, SceneEvent } from '../../animation/timeline/model.ts';
import { flushAt, type FlushInputs } from './bloodFlow.ts';

const block = (clipId: string, start: number, length: number): ClipBlock => ({
  id: clipId, clipId, start, length, speed: 1, offset: 0, weight: 1, blendIn: 0, blendOut: 0, loop: true,
});
const fart = (t: number): SceneEvent => ({ id: `e${t}`, t, kind: 'fart', presetId: 'fart.classic', sizeScale: 1, seed: 1 } as unknown as SceneEvent);
const inputs = (over: Partial<FlushInputs> = {}): FlushInputs => ({
  expressionAt: () => ({}), blocks: [], poseClipId: 'clip.idle_breathing', events: [], ...over,
});

describe('blood flow flush (SPEC §39.1)', () => {
  it('is zero for a calm character', () => {
    expect(flushAt(5, inputs())).toBe(0);
  });

  it('builds up with a held embarrassed expression and lags its start', () => {
    const embarrassed = inputs({ expressionAt: (t): Record<string, number> => (t >= 2 ? { expr_embarrassed: 1 } : {}) });
    expect(flushAt(2.1, embarrassed)).toBeLessThan(0.15);
    expect(flushAt(8, embarrassed)).toBeGreaterThan(0.95);
  });

  it('fades after the expression ends, without state', () => {
    const laugh = inputs({ expressionAt: (t): Record<string, number> => (t >= 1 && t < 4 ? { expr_laugh: 1 } : {}) });
    const during = flushAt(3.9, laugh);
    const after = flushAt(5.5, laugh);
    expect(after).toBeGreaterThan(0);
    expect(after).toBeLessThan(during);
    expect(flushAt(5.5, laugh)).toBe(after);
  });

  it('flushes after exertion clips and briefly after a fart', () => {
    expect(flushAt(4, inputs({ blocks: [block('clip.react_jump_up', 0, 4)] }))).toBeCloseTo(0.75, 2);
    const f = inputs({ events: [fart(10)] });
    expect(flushAt(9.9, f)).toBe(0);
    expect(flushAt(10.6, f)).toBeGreaterThan(0.3);
    expect(flushAt(20, f)).toBeLessThan(0.01);
  });

  it('stays in 0–1 when everything adds up', () => {
    const all = inputs({ expressionAt: () => ({ expr_embarrassed: 1 }), blocks: [block('clip.cov_pair_fight_a', 0, 10)], events: [fart(5)] });
    const v = flushAt(6, all);
    expect(v).toBeGreaterThan(0.9);
    expect(v).toBeLessThanOrEqual(1);
  });
});
