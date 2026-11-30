import { describe, expect, it } from 'vitest';
import { FOODS } from '../data/foods.ts';
import { advance, feed } from './gas.ts';
import { asksNow, bedNight, gassiest, LINES, nightOf, rewardLine, sorryLine } from './bedScene.ts';
import { DEFAULT_LOOK, newSave } from './save.ts';
import type { FoodId } from './types.ts';

const at = (day: number, h: number, m = 0): number => (day - 1) * 1440 + h * 60 + m;
const save = () => newSave({ him: DEFAULT_LOOK, tolerance: 'average', dress: 'dressed', seed: 4 });

describe('bedtime', () => {
  it('asks once a night, from 22:30, past midnight too', () => {
    expect(asksNow(at(1, 22, 29), null)).toBe(false);
    expect(asksNow(at(1, 22, 30), null)).toBe(true);
    expect(asksNow(at(2, 0, 40), null)).toBe(true);
    expect(asksNow(at(2, 1, 5), null)).toBe(false);
    expect(asksNow(at(2, 0, 40), nightOf(at(1, 23)))).toBe(false);
    expect(asksNow(at(2, 22, 45), nightOf(at(1, 23)))).toBe(true);
  });
  it('alternates the two nights', () => {
    const kinds = [1, 2, 3, 4].map((d) => bedNight({ time: at(d, 23), seed: 4 }));
    expect(new Set(kinds).size).toBe(2);
    expect(kinds[0]).not.toBe(kinds[1]);
    expect(kinds[0]).toBe(kinds[2]);
    expect(bedNight({ time: at(1, 23), seed: 4 })).toBe(bedNight({ time: at(2, 0, 30), seed: 4 }));
  });
  it('blames the food he gave her that day that made the most gas', () => {
    let s = { ...save(), fridge: ['fizzy', 'beans', 'cheese'] as FoodId[], time: at(1, 10) };
    for (const food of ['fizzy', 'beans', 'cheese'] as const) {
      const r = feed(s, food, { favourites: [], refuses: 'eggs' });
      expect(r.ok).toBe(true);
      s = { ...r.save };
    }
    s = advance(s, 13 * 60);
    expect(gassiest(s.girls.sophie, s.time)).toBe('beans');
    expect(sorryLine('beans')).toBe('Sorry. It was all those beans you gave me.');
    // The next day's night: nothing from that day.
    expect(gassiest(s.girls.sophie, at(2, 23))).toBeNull();
    expect(sorryLine(null)).not.toContain('you gave me');
    for (const food of Object.keys(FOODS) as FoodId[]) expect(sorryLine(food)).toMatch(/you gave me\.$/);
  });
  it('says she was spoiled only when he fed her', () => {
    expect(rewardLine(true)).toContain('spoiled');
    expect(rewardLine(false)).not.toContain('spoiled');
    expect(Object.values(LINES).every((l) => l.length > 5)).toBe(true);
  });
});
