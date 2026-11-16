// SPEC §49.1: windowed live scheduling. Every planned item is scheduled exactly once, in order, never more than
// LIVE_WINDOW_S ahead of the audio clock, and always at least LIVE_REFILL_S − one tick before it starts.
import { describe, expect, it } from 'vitest';
import { firstHorizon, LIVE_REFILL_S, LIVE_WINDOW_S, refillHorizon, windowEnd } from './liveWindow.ts';
import { createSynthClip } from './clips.ts';
import { planPlayback } from './mixer.ts';
import type { AudioClip } from '../animation/timeline/model.ts';

/** A 470-s film's worth of clips: a long sound every 14 s (the ambience tiles' rhythm) and a short one every 2.5 s. */
function filmClips(): AudioClip[] {
  const clips: AudioClip[] = [];
  for (let t = 0, i = 0; t < 470; t += 14, i++) clips.push(createSynthClip(`amb${i}`, 'fart.long', t, i));
  for (let t = 1, i = 0; t < 470; t += 2.5, i++) clips.push(createSynthClip(`fx${i}`, 'fart.short', t, i));
  return clips;
}

/** Simulates a play from `from`: the first window, then a top-up per 1/30 s tick of the audio clock. */
function simulate(items: ReadonlyArray<{ when: number; clipId: string }>, total: number) {
  const scheduled: Array<{ clipId: string; at: number; when: number }> = [];
  let horizon = firstHorizon(total);
  let next = windowEnd(items, 0, horizon >= total ? Infinity : horizon);
  for (let i = 0; i < next; i++) scheduled.push({ clipId: items[i]!.clipId, at: 0, when: items[i]!.when });
  let maxBatch = next;
  for (let elapsed = 0; elapsed <= total + 1; elapsed += 1 / 30) {
    const h = refillHorizon(horizon, elapsed, total);
    if (h === null) continue;
    const end = windowEnd(items, next, h >= total ? Infinity : h);
    for (let i = next; i < end; i++) scheduled.push({ clipId: items[i]!.clipId, at: elapsed, when: items[i]!.when });
    maxBatch = Math.max(maxBatch, end - next);
    next = end;
    horizon = h;
  }
  return { scheduled, maxBatch };
}

describe('live window', () => {
  it('starts with LIVE_WINDOW_S, or the whole remainder of a short timeline', () => {
    expect(firstHorizon(470)).toBe(LIVE_WINDOW_S);
    expect(firstHorizon(12)).toBe(12);
    expect(firstHorizon(-1)).toBe(0);
  });

  it('tops up only once less than LIVE_REFILL_S is scheduled ahead, never past the end', () => {
    expect(refillHorizon(30, 0, 470)).toBeNull();
    expect(refillHorizon(30, 30 - LIVE_REFILL_S - 0.01, 470)).toBeNull();
    expect(refillHorizon(30, 6, 470)).toBe(36);
    expect(refillHorizon(460, 450, 470)).toBe(470);
    expect(refillHorizon(470, 469, 470)).toBeNull();
  });

  it('finds the batch end in a sorted plan', () => {
    const items = [0, 0, 3, 10, 29.9, 30, 31].map((when) => ({ when }));
    expect(windowEnd(items, 0, 30)).toBe(5);
    expect(windowEnd(items, 5, 30)).toBe(5);
    expect(windowEnd(items, 5, 31)).toBe(6);
    expect(windowEnd(items, 5, Infinity)).toBe(7);
  });

  it('schedules every item of a 470-s plan exactly once, ahead of time, in small batches', () => {
    const from = 0;
    const items = planPlayback(filmClips(), undefined, from, 470);
    const { scheduled, maxBatch } = simulate(items, 470 - from);
    expect(scheduled.map((s) => s.clipId)).toEqual(items.map((i) => i.clipId));
    expect(new Set(scheduled.map((s) => s.clipId)).size).toBe(items.length);
    for (const s of scheduled) {
      // Never more than a window ahead; never later than LIVE_REFILL_S − a tick before it sounds.
      expect(s.when - s.at).toBeLessThanOrEqual(LIVE_WINDOW_S + 1e-9);
      if (s.at > 0) expect(s.when - s.at).toBeGreaterThanOrEqual(LIVE_REFILL_S - 0.05);
    }
    // The first Play renders half a minute of sounds, not the film's (about 15 of ~220 items).
    expect(scheduled.filter((s) => s.at === 0).length).toBeLessThan(items.length / 10);
    expect(maxBatch).toBeLessThan(20);
  });

  it('plans from the playhead: windows count from it, every remaining item once', () => {
    const from = 300.5;
    const items = planPlayback(filmClips(), undefined, from, 470);
    expect(items.length).toBeGreaterThan(50);
    expect(items.every((i) => i.when >= 0 && i.when < 470 - from)).toBe(true);
    const { scheduled } = simulate(items, 470 - from);
    expect(scheduled.map((s) => s.clipId)).toEqual(items.map((i) => i.clipId));
    expect(scheduled.filter((s) => s.at === 0).every((s) => s.when < 30)).toBe(true);
  });
});
