// §49.2 (follow-up #45): the render's wait for the cloth bakes is a stall timeout (renderWait.ts), not a fixed 3 min.
import { describe, expect, it } from 'vitest';
import { STALL_MS, StallTimer, WAIT_CAP_MS } from './renderWait.ts';

describe('render wait stall timeout', () => {
  it('runs out after STALL_MS without progress', () => {
    const timer = new StallTimer(1000, 0);
    expect(timer.update(0, 1000 + STALL_MS - 1)).toBe(true);
    expect(timer.update(0, 1000 + STALL_MS)).toBe(false);
    expect(timer.reason(1000 + STALL_MS)).toBe('stalled');
  });

  it('moves the deadline while the work progresses (a long bake never fails)', () => {
    const timer = new StallTimer(0, 0, 1000, 1e9);
    let mark = 0;
    // Ten minutes of a bake that writes frames every 400 ms.
    for (let now = 0; now < 600_000; now += 100) {
      if (now % 400 === 0) mark++;
      expect(timer.update(mark, now)).toBe(true);
    }
    // Then it stops progressing (the last frame came at 599.6 s).
    expect(timer.update(mark, 599_600 + 999)).toBe(true);
    expect(timer.update(mark, 599_600 + 1000)).toBe(false);
    expect(timer.waited(600_600)).toBe(600_600);
  });

  it('stops at the overall cap even while progressing', () => {
    const timer = new StallTimer(0, 0, 1000, 5000);
    expect(timer.update(1, 4000)).toBe(true);
    expect(timer.update(2, 5000)).toBe(false);
    expect(timer.reason(5000)).toBe('cap');
    expect(WAIT_CAP_MS).toBeGreaterThan(STALL_MS);
  });
});
