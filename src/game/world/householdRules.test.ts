import { describe, expect, it } from 'vitest';
import { FRIENDS, leanStageable, stageable, visitOn, visitsFor } from './householdRules.ts';

describe('household rules', () => {
  it('the sister is never in their bed; nobody is staged away', () => {
    expect(stageable('chiara', 'sleep')).toBe(false);
    expect(stageable('chiara', 'bed_phone')).toBe(false);
    expect(stageable('chiara', 'read')).toBe(true);
    expect(stageable('kiki', 'away')).toBe(false);
  });

  it('the lean free roam never sends anyone to the fridge', () => {
    for (const g of ['sophie', 'kiki', 'elena', 'maya', 'chiara'] as const) expect(leanStageable(g, 'fridge')).toBe(false);
    expect(leanStageable('kiki', 'cook')).toBe(true);
    expect(leanStageable('chiara', 'sleep')).toBe(false);
  });

  it('visits: only the friends, an hour or more, over by 23:30, seeded', () => {
    let seen = 0;
    for (let day = 1; day <= 60; day++) {
      const v = visitsFor(day, 1234);
      expect(visitsFor(day, 1234)).toEqual(v);
      for (const x of v) {
        seen++;
        expect(FRIENDS).toContain(x.girl);
        expect(x.leave - x.arrive).toBeGreaterThanOrEqual(60);
        expect(x.leave).toBeLessThanOrEqual(23.5 * 60);
        expect(visitOn(v, x.girl, x.arrive)).toBe(true);
        expect(visitOn(v, x.girl, x.leave)).toBe(false);
      }
    }
    expect(seen).toBeGreaterThan(30);
  });
});
