import { describe, expect, it } from 'vitest';
import { rand } from '../random.ts';
import { FOOD_IDS } from '../../data/foods.ts';
import { contestResult, scoreRating, starsFor, stinkiest, truthOf } from './contest.ts';
import { drawFart, drawRound, type RequestFart } from './farts.ts';
import {
  CLINIC_TESTS, clinicBreathe, clinicDone, clinicStart, guessSetup, roulettePick, rouletteSetup, seekTurns, sniffRounds, sniffScore, todCard,
} from './games.ts';

const fart = (o: Partial<RequestFart> = {}): RequestFart => ({ girl: 'kiki', zone: 'strong', kind: 'long', stink: 25, food: null, ...o });

describe('contest training', () => {
  it('turns stink into 1 to 5 stars', () => {
    expect(starsFor(2)).toBe(1);
    expect(starsFor(10)).toBe(2);
    expect(starsFor(20)).toBe(3);
    expect(starsFor(30)).toBe(4);
    expect(starsFor(50)).toBe(5);
  });
  it('scores a rating against the hidden truth', () => {
    const f = fart();
    const t = truthOf(f);
    expect(t).toEqual({ stars: 4, word: 'long' });
    expect(scoreRating(f, { stars: 4, word: 'long' })).toBe(100);
    expect(scoreRating(f, { stars: 3, word: 'deep' })).toBe(45 + 15);
    expect(scoreRating(f, { stars: 1, word: 'squeaky' })).toBe(0);
  });
  it('names the stinkiest girl and rewards the right verdict', () => {
    const farts = [fart({ girl: 'kiki', stink: 10 }), fart({ girl: 'elena', stink: 30, kind: 'deadly' }), fart({ girl: 'kiki', stink: 12 })];
    expect(stinkiest(farts)).toBe('elena');
    const perfect = farts.map((f) => truthOf(f));
    const right = contestResult(farts, perfect, 'elena');
    expect(right.score).toBe(100);
    expect(right.won).toBe(true);
    const wrong = contestResult(farts, [], 'kiki');
    expect(wrong.score).toBe(0);
    expect(wrong.won).toBe(false);
  });
  it('draws plausible farts off-screen, leaning to her signature', () => {
    const r = rand(4);
    const round = drawRound([{ girl: 'elena', gas: 90, flavour: 'eggs' }, { girl: 'maya', gas: 90, flavour: null }], 20, r);
    expect(round).toHaveLength(40);
    expect(round.filter((f) => f.girl === 'elena')).toHaveLength(20);
    for (const f of round) expect(f.stink).toBeGreaterThan(0);
    const empty = drawFart({ girl: 'kiki', gas: 0, flavour: null }, r);
    expect(['dud', 'weak', 'normal']).toContain(empty.zone);
  });
});

describe('the small games', () => {
  it('guess what I ate: the truth among distinct options, with a clue', () => {
    const g = guessSetup('sophie', 'curry', rand(1));
    expect(g.options).toHaveLength(4);
    expect(new Set(g.options).size).toBe(4);
    expect(g.options).toContain('curry');
    expect(g.clue.length).toBeGreaterThan(5);
    for (let i = 0; i < 40; i++) {
      const secret = guessSetup('sophie', null, rand(i));
      expect(FOOD_IDS).toContain(secret.truth);
      expect(secret.truth).not.toBe('eggs');
    }
  });
  it('sniff challenge: rounds among the girls, scored', () => {
    const rounds = sniffRounds(['kiki', 'maya'], 3, rand(3));
    expect(rounds).toHaveLength(3);
    for (const x of rounds) expect(x.options.sort()).toEqual(['kiki', 'maya']);
    expect(sniffScore(rounds, rounds.map((x) => x.truth))).toEqual({ right: 3, score: 100, won: true });
    expect(sniffScore(rounds, [null, null, null]).won).toBe(false);
  });
  it('the clinic trains more with deep breaths, and a faint ends it', () => {
    let deep = clinicStart(0);
    let shallow = clinicStart(0);
    for (let i = 0; i < CLINIC_TESTS.length; i++) {
      deep = clinicBreathe(deep, 'deep', 'iron', 0);
      shallow = clinicBreathe(shallow, 'shallow', 'iron', 0);
    }
    expect(clinicDone(deep) && clinicDone(shallow)).toBe(true);
    expect(deep.training).toBeGreaterThan(shallow.training);
    expect(deep.meter).toBeGreaterThan(shallow.meter);
    let weak = clinicStart(80);
    weak = clinicBreathe(weak, 'deep', 'glass', 0);
    expect(weak.fainted).toBe(true);
    expect(clinicBreathe(weak, 'deep', 'glass', 0)).toBe(weak);
    // Training softens the next visit.
    expect(clinicBreathe(clinicStart(0), 'deep', 'average', 40).meter).toBeLessThan(clinicBreathe(clinicStart(0), 'deep', 'average', 0).meter);
  });
  it('roulettes: the box loses on the loaded one, the laundry wins on the clean one', () => {
    const box = rouletteSetup('box', rand(5));
    expect(roulettePick(box, box.special, rand(1)).won).toBe(false);
    expect(roulettePick(box, (box.special + 1) % box.size, rand(1)).won).toBe(true);
    const laundry = rouletteSetup('laundry', rand(6));
    const win = roulettePick(laundry, laundry.special, rand(2));
    expect(win.won).toBe(true);
    expect(win.food).not.toBeNull();
    expect(roulettePick(laundry, (laundry.special + 1) % laundry.size, rand(2)).meter).toBeGreaterThan(0);
  });
  it('hide and seek always ends found; truth or dare never repeats a card', () => {
    for (let i = 0; i < 20; i++) expect(seekTurns('shower', rand(i))).toBeGreaterThanOrEqual(2);
    expect(seekTurns('closet', rand(1))).toBe(1);
    const a = todCard('dare', rand(1), null);
    const b = todCard('dare', rand(1), a.kind === 'dare' ? a.dare.text : null);
    expect(a.kind === 'dare' && b.kind === 'dare' && a.dare.text !== b.dare.text).toBe(true);
  });
});
