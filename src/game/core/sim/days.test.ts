// The variety simulation (GAME_LANES LA 3, GAME_BATCHES S2.6): 14 days of the director, headless. Every hour has
// something possible, at least 15 different events per week, no event more than twice a day.
import { describe, expect, it } from 'vitest';
import type { ChapterId } from '../contracts.ts';
import { distinctCards, maxPerDay, simulateDays } from './days.ts';

const CHAPTERS: ChapterId[] = [1, 2, 3, 4, 5, 'free'];

describe('the director over 14 days', () => {
  for (const chapter of CHAPTERS) {
    for (const seed of [1, 2024]) {
      it(`chapter ${chapter}, seed ${seed}: something possible every hour, variety, no repeats`, () => {
        const hours = simulateDays({ days: 14, seed, chapter });
        expect(hours).toHaveLength(14 * 24);
        const empty = hours.filter((h) => h.fitting === 0).map((h) => `day ${h.day} ${(h.time % 1440) / 60}h`);
        expect(empty, 'hours with nothing possible').toEqual([]);
        expect(distinctCards(hours, 1, 7).size, 'week 1').toBeGreaterThanOrEqual(15);
        expect(distinctCards(hours, 8, 14).size, 'week 2').toBeGreaterThanOrEqual(15);
        const worst = maxPerDay(hours);
        expect(worst.count, `${worst.card} on day ${worst.day}`).toBeLessThanOrEqual(2);
      });
    }
  }

  it('keeps the sister out of every fart event', () => {
    const hours = simulateDays({ days: 14, seed: 7, chapter: 'free' });
    for (const h of hours) {
      for (const e of h.events) {
        if (e.kind === 'roam_fart' || e.kind === 'request') expect(e.girl).not.toBe('chiara');
        if (e.kind === 'situation') expect(e.request.girls).not.toContain('chiara');
      }
    }
  });

  it('brings friends only from chapter 2, and draws sessions on most days', () => {
    const ch1 = simulateDays({ days: 7, seed: 3, chapter: 1 });
    expect(ch1.flatMap((h) => h.events).some((e) => e.kind === 'visit')).toBe(false);
    const ch2 = simulateDays({ days: 7, seed: 3, chapter: 2 });
    expect(ch2.flatMap((h) => h.events).some((e) => e.kind === 'visit' && e.arrive)).toBe(true);
    const daysWithSession = new Set(ch2.filter((h) => h.events.some((e) => e.kind === 'situation')).map((h) => h.day));
    expect(daysWithSession.size).toBeGreaterThanOrEqual(5);
  });

  it('is deterministic for a seed', () => {
    const a = simulateDays({ days: 3, seed: 11, chapter: 2 });
    const b = simulateDays({ days: 3, seed: 11, chapter: 2 });
    expect(a).toEqual(b);
  });
});
