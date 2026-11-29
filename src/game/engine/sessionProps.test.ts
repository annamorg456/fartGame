import { describe, expect, it } from 'vitest';
import { type InsideBox, lensPlace, propVisible } from './sessionProps.ts';
import { hideFits, HIDE } from './offers.ts';

/** The closet as the bake places it (session-closet: the big closet, yaw −90, its doorway toward the room, west). */
const CLOSET: InsideBox = { at: [3.81, 0.625, 3.088], half: [0.8125, 0.625, 0.85], yaw: -90, frontZ: 0.55 };

describe('the session props by where the lens is', () => {
  it('knows inside the closet, at its front, and the room', () => {
    // Over the pair inside it.
    expect(lensPlace({ x: 4.0, y: 1.0, z: 2.9 }, CLOSET)).toEqual({ inside: true, atFront: false });
    // At its doorway side (closet-local z over 0.55 is world x under 3.26).
    expect(lensPlace({ x: 3.1, y: 1.0, z: 3.0 }, CLOSET)).toEqual({ inside: true, atFront: true });
    // 'The closet from the room'.
    expect(lensPlace({ x: 1.6, y: 1.25, z: 3.9 }, CLOSET)).toEqual({ inside: false, atFront: false });
    expect(lensPlace({ x: 0, y: 1, z: 0 }, null)).toEqual({ inside: false, atFront: false });
  });

  it('shows the big closet from inside, its front wall unless the lens is at it, the small one from the room', () => {
    const inside = { inside: true, atFront: false };
    const front = { inside: true, atFront: true };
    const room = { inside: false, atFront: false };
    expect([propVisible('inside', inside), propVisible('insideBack', inside), propVisible('outside', inside)]).toEqual([true, true, false]);
    expect([propVisible('inside', front), propVisible('insideBack', front), propVisible('outside', front)]).toEqual([true, false, false]);
    expect([propVisible('inside', room), propVisible('insideBack', room), propVisible('outside', room)]).toEqual([false, false, true]);
    expect(propVisible('always', room)).toBe(true);
  });
});

describe('hide and seek in free roam', () => {
  it('fits from 11:00 to 21:00 with her gas, once a game day', () => {
    const noon = 12 * 60;
    expect(hideFits(noon, HIDE.gas, null)).toBe(true);
    expect(hideFits(noon, HIDE.gas - 1, null)).toBe(false);
    expect(hideFits(9 * 60, 80, null)).toBe(false);
    expect(hideFits(21 * 60, 80, null)).toBe(false);
    expect(hideFits(noon, 80, 0)).toBe(false);
    expect(hideFits(noon + 1440, 80, 0)).toBe(true);
  });
});
