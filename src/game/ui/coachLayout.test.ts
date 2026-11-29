import { describe, expect, it } from 'vitest';
import { arrowFor, arrowRect, COACH_TOP, edgeArrow, inflate, overlap, placeCoach, pointRect, type Rect } from './coachLayout.ts';

const VIEW = { w: 1280, h: 720 };
const COACH = { w: 340, h: 230 };
/** The game's own boxes at 1280 x 720 (hud.css, session.css): the dialog box, the bar, the fridge, the stats panel. */
const DIALOG: Rect = { x: 102, y: 500, w: 1075, h: 180 };
const BAR: Rect = { x: 128, y: 586, w: 1024, h: 100 };
const FRIDGE: Rect = { x: 360, y: 180, w: 560, h: 360 };
const STATS: Rect = { x: 960, y: 16, w: 300, h: 160 };
const CLOCK: Rect = { x: 20, y: 16, w: 150, h: 70 };

const clear = (spot: { x: number; y: number }, rects: Rect[]): boolean => rects.every((r) => overlap({ ...spot, ...COACH }, r) === 0);

describe('the coach card placement', () => {
  it('takes the left column under the clock when nothing is there', () => {
    expect(placeCoach(VIEW, COACH, [CLOCK, STATS])).toEqual({ x: 20, y: COACH_TOP });
  });

  it('never covers the dialog box, the bar, the fridge or the HUD panels', () => {
    for (const keep of [[DIALOG], [BAR], [FRIDGE], [DIALOG, STATS, CLOCK], [BAR, STATS], [FRIDGE, STATS, CLOCK]]) {
      const spot = placeCoach(VIEW, COACH, keep);
      expect(clear(spot, keep)).toBe(true);
      expect(spot.y + COACH.h).toBeLessThanOrEqual(VIEW.h);
    }
  });

  it('moves away from what it points at', () => {
    // A target where the coach would go first (the left column): it takes another spot.
    const target = inflate({ x: 30, y: 200, w: 200, h: 80 }, 14);
    const spot = placeCoach(VIEW, COACH, [target, CLOCK, STATS]);
    expect(clear(spot, [target, CLOCK, STATS])).toBe(true);
  });

  it('falls back to the spot that covers the least when nothing is clear', () => {
    const everything: Rect = { x: 0, y: 0, w: VIEW.w, h: VIEW.h };
    const spot = placeCoach(VIEW, COACH, [everything]);
    expect(spot.x).toBeGreaterThanOrEqual(0);
    expect(spot.y).toBeGreaterThanOrEqual(0);
  });
});

describe('the arrows', () => {
  it('points down at the low parts (the bar, the dialog, the Sniff button) from above them', () => {
    const a = arrowFor(BAR, VIEW);
    expect(a.dir).toBe('down');
    expect(a.y).toBeLessThan(BAR.y);
    expect(overlap(arrowRect(a), BAR)).toBe(0);
  });

  it('points at the right-hand panels from their left, at the left-hand ones from their right', () => {
    const gas: Rect = { x: 972, y: 70, w: 276, h: 30 };
    const a = arrowFor(gas, VIEW);
    expect(a.dir).toBe('right');
    expect(overlap(arrowRect(a), gas)).toBe(0);
    const b = arrowFor(CLOCK, VIEW);
    expect(b.dir).toBe('left');
    expect(overlap(arrowRect(b), CLOCK)).toBe(0);
  });

  it('puts an off-screen point on the edge, pointing its way', () => {
    const right = edgeArrow({ x: 3000, y: 360 }, VIEW);
    expect(right.x).toBeCloseTo(VIEW.w - 56);
    expect(right.angle).toBeCloseTo(0);
    const behindLeft = edgeArrow({ x: -500, y: 700 }, VIEW);
    expect(behindLeft.x).toBeGreaterThanOrEqual(56 - 1e-6);
    expect(behindLeft.y).toBeLessThanOrEqual(VIEW.h - 56 + 1e-6);
    expect(Math.cos(behindLeft.angle)).toBeLessThan(0);
  });

  it('keeps the world arrow box over its point', () => {
    const r = pointRect({ x: 600, y: 300 });
    expect(r.y + r.h).toBeGreaterThanOrEqual(300);
    expect(r.x).toBeLessThan(600);
    expect(r.x + r.w).toBeGreaterThan(600);
  });
});
