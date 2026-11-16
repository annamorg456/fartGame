import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindInvalidate, frameActivity, holdFrames, pulseFrames, requestFrame, setFrameHold } from './activity.ts';

afterEach(() => {
  bindInvalidate(null);
  frameActivity.reset();
});

describe('frame activity (PERF5)', () => {
  it('holds are reference-counted per key and invalidate on start and end', () => {
    const invalidate = vi.fn();
    bindInvalidate(invalidate);
    const a = holdFrames('playback');
    const b = holdFrames('playback');
    expect(frameActivity.continuous()).toBe(true);
    a();
    a();
    expect(frameActivity.holds()).toEqual(['playback']);
    b();
    expect(frameActivity.continuous()).toBe(false);
    expect(invalidate).toHaveBeenCalledTimes(4);
  });

  it('state holds are idempotent; pulses last their time; requests invalidate once each', () => {
    const invalidate = vi.fn();
    bindInvalidate(invalidate);
    setFrameHold('loading', true);
    setFrameHold('loading', true);
    expect(frameActivity.holds()).toEqual(['loading']);
    setFrameHold('loading', false);
    expect(frameActivity.holds()).toEqual([]);
    pulseFrames(100);
    const now = performance.now();
    expect(frameActivity.continuous(now)).toBe(true);
    expect(frameActivity.continuous(now + 200)).toBe(false);
    invalidate.mockClear();
    requestFrame();
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(frameActivity.requested).toBe(1);
  });

  it('binding while something holds frames starts the loop', () => {
    holdFrames('cloth');
    const invalidate = vi.fn();
    bindInvalidate(invalidate);
    expect(invalidate).toHaveBeenCalledTimes(1);
  });
});
