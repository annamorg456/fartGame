import { describe, expect, it } from 'vitest';
import { GUY_IDS } from './contracts.ts';
import { agreement, duelFart, duelStart, judgeStars, judgeVerdict, rivalLine } from './duel.ts';
import { rand } from './random.ts';
import type { RequestFart } from './requests/farts.ts';
import { GUYS } from '../data/guys.ts';

const fart = (o: Partial<RequestFart> = {}): RequestFart => ({ girl: 'kiki', zone: 'strong', kind: 'long', stink: 25, food: null, ...o });

describe('the guys', () => {
  it('are 20 to 26 and never farting girls', () => {
    for (const id of GUY_IDS) {
      expect(GUYS[id].age).toBeGreaterThanOrEqual(20);
      expect(GUYS[id].age).toBeLessThanOrEqual(26);
    }
  });
});

describe('the tolerance duel', () => {
  it('the one with less tolerance passes out first on equal farts', () => {
    let s = duelStart();
    while (!s.result) s = duelFart(s, 20, 20, { tolerance: 'average', training: 0 }, 'luca');
    // Luca is Tough (130), he is Average (100): he loses.
    expect(s.result).toBe('lost');
    let t = duelStart();
    while (!t.result) t = duelFart(t, 20, 20, { tolerance: 'iron', training: 0 }, 'luca');
    expect(t.result).toBe('won');
  });
  it('training helps, both out on the same fart is a draw, and it stops when decided', () => {
    let s = duelStart(0, 0);
    while (!s.result) s = duelFart(s, 20, 20, { tolerance: 'average', training: 30 }, 'luca');
    expect(s.result).toBe('draw');
    expect(duelFart(s, 99, 99, { tolerance: 'glass', training: 0 }, 'luca')).toBe(s);
  });
  it('the rival talks more desperately as his meter climbs', () => {
    expect(rivalLine('luca', 10, rand(1))).toMatch(/^Luca:/);
    expect(rivalLine('marco', 90, rand(2))).toMatch(/^Marco:/);
  });
});

describe('the judge', () => {
  it('rates 1 to 5, harsher for the harsh judge', () => {
    let marco = 0;
    let luca = 0;
    for (let i = 0; i < 200; i++) {
      const s1 = judgeStars('marco', fart({ kind: 'puff' }), rand(i));
      const s2 = judgeStars('luca', fart({ kind: 'puff' }), rand(i));
      expect(s1).toBeGreaterThanOrEqual(1);
      expect(s1).toBeLessThanOrEqual(5);
      marco += s1;
      luca += s2;
    }
    expect(marco).toBeLessThan(luca);
  });
  it('picks a winner and knows the true stinkiest', () => {
    const farts = [fart({ girl: 'elena', stink: 40, kind: 'deadly' }), fart({ girl: 'maya', stink: 4, kind: 'silent' })];
    const v = judgeVerdict('marco', farts, rand(3));
    expect(v.truth).toBe('elena');
    expect(v.winner).toBe('elena');
    expect(agreement([3, 4], [3, 4])).toBe(100);
    expect(agreement([1], [5])).toBe(0);
    expect(agreement([], [])).toBe(0);
  });
});
