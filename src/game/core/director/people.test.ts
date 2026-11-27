import { describe, expect, it } from 'vitest';
import { FART_GIRL_IDS, GIRL_IDS } from '../contracts.ts';
import { rand } from '../random.ts';
import { FOOD_IDS } from '../../data/foods.ts';
import { GIRLS } from '../../data/girls.ts';
import { LINES } from '../../data/lines/index.ts';
import { fillLine, type LineMemory, linesFor, pickLine } from './lines.ts';
import { moodAfter, moodDelta, withSignature } from './people.ts';

describe('the girls\' profiles', () => {
  it('are all 20 to 26 with long hair styles', () => {
    for (const id of GIRL_IDS) {
      const g = GIRLS[id];
      expect(g.age).toBeGreaterThanOrEqual(20);
      expect(g.age).toBeLessThanOrEqual(26);
      expect(['loose', 'braid', 'ponytail']).toContain(g.hairStyle);
    }
  });
  it('gives each fart girl a signature and the sister none', () => {
    expect(GIRLS.chiara.signature).toBeNull();
    for (const id of FART_GIRL_IDS) expect(GIRLS[id].signature).not.toBeNull();
  });
  it('has one refused food that is not also a favourite, and favourites that exist', () => {
    for (const id of GIRL_IDS) {
      const t = GIRLS[id].taste;
      expect(t.favourites).not.toContain(t.refuses);
      for (const f of [...t.favourites, t.refuses]) expect(FOOD_IDS).toContain(f);
    }
  });
  it('has four different personalities among the fart girls', () => {
    expect(new Set(FART_GIRL_IDS.map((id) => GIRLS[id].personality)).size).toBe(4);
  });
});

describe('moods', () => {
  it('likes favourites more, dips on the refused food, and clamps', () => {
    expect(moodDelta('sophie', { kind: 'fed', food: 'curry' })).toBeGreaterThan(moodDelta('sophie', { kind: 'fed', food: 'beans' }));
    expect(moodDelta('sophie', { kind: 'fed', food: 'eggs' })).toBeLessThan(0);
    expect(moodAfter('sophie', 98, { kind: 'faint' })).toBe(100);
    expect(moodAfter('maya', 1, { kind: 'ignored' })).toBe(0);
  });
  it('the sister does not care about the fart events', () => {
    expect(moodDelta('chiara', { kind: 'sniffed' })).toBe(0);
    expect(moodDelta('chiara', { kind: 'faint' })).toBe(0);
  });
  it('signature kinds lean her farts only where the zone allows', () => {
    const r = rand(5);
    let elena = 0;
    for (let i = 0; i < 400; i++) if (withSignature('elena', 'deadly', 'long', r) === 'deadly') elena++;
    expect(elena).toBeGreaterThan(80);
    for (let i = 0; i < 100; i++) expect(withSignature('elena', 'weak', 'squeak', r)).toBe('squeak');
    expect(withSignature('chiara', 'deadly', 'long', r)).toBe('long');
  });
});

describe('line pools', () => {
  it('have at least three lines for every personality that has a pool', () => {
    for (const [key, pool] of Object.entries(LINES)) {
      for (const [p, list] of Object.entries(pool)) {
        // A couple of sister cases carry two lines; everything else carries three or more.
        expect(list!.length, `${key}/${p}`).toBeGreaterThanOrEqual(p === 'sister' || /^(ask|req)_/.test(key) ? 2 : 3);
      }
    }
  });
  it('cover the core cases for each fart girl and the sister\'s story cases', () => {
    for (const key of ['greet', 'fed', 'fed_favourite', 'refused', 'sniffed', 'want_more', 'after_faint', 'survived', 'roam_fart']) {
      for (const id of FART_GIRL_IDS) expect(linesFor(key, GIRLS[id].personality).length, `${key}/${id}`).toBeGreaterThan(0);
    }
    for (const key of ['sister_out', 'invite', 'sleepover', 'contest', 'walk_in']) expect(linesFor(key, 'sister').length).toBeGreaterThan(0);
  });
  it('never picks the same line twice in a row', () => {
    const memory: LineMemory = {};
    const r = rand(1);
    let last = '';
    for (let i = 0; i < 200; i++) {
      const line = pickLine('greet', 'kiki', r, memory)!;
      expect(line).not.toBe(last);
      last = line;
    }
  });
  it('fills placeholders and keeps unknown ones', () => {
    expect(fillLine('{food}? For {him}.', { food: 'Curry', him: 'Theo' })).toBe('Curry? For Theo.');
    expect(fillLine('{friend}', {})).toBe('{friend}');
    const line = pickLine('refused', 'sophie', rand(2), {}, { food: 'Eggs' })!;
    expect(line).not.toContain('{food}');
  });
  it('returns null for a case without lines', () => {
    expect(pickLine('nothing_here', 'sophie', rand(3), {})).toBeNull();
  });
});
