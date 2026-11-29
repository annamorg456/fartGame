import { describe, expect, it } from 'vitest';
import { SOPHIE_TASTE } from '../data/foods.ts';
import { affordable, cursorAt, kindFor, outOfGas, periodFor, startsRun, zoneAt, zonesFor } from './bar.ts';
import { clockText, dayText, timeOfDay } from './clock.ts';
import { advance, dayRestock, dayRestocks, digest, feed, fridgeFor, pending, restock, stockDay } from './gas.ts';
import { fartChancePerMinute, rollFart, sniffGain, WANT_MORE_GAS, wantsMore } from './farts.ts';
import { rand, weighted } from './random.ts';
import { DEFAULT_LOOK, newSave, parseSave } from './save.ts';
import { addFart, fainted, freshMeter, HITS, meterGain, RECOVER_AFTER, SESSION_METER, sessionGain, stinkOf, tickMeter } from './stink.ts';

const save = () => newSave({ him: DEFAULT_LOOK, tolerance: 'average', dress: 'dressed', seed: 7 });

describe('the stink model (GAME_PLAN 7.1)', () => {
  it('multiplies hit, position, food and the run', () => {
    expect(stinkOf('normal', 'faceSitSquat', 1, 0)).toBeCloseTo(15);
    expect(stinkOf('deadly', 'faceSitReal', 1.2, 0)).toBeCloseTo(24 * 1.7 * 1.2);
    expect(stinkOf('strong', 'faceSitSquat', 1, 2)).toBeCloseTo(16 * 1.5 * 1.2);
  });

  it('scales the meter by tolerance', () => {
    expect(meterGain(20, 'average')).toBeCloseTo(20);
    expect(meterGain(20, 'glass')).toBeCloseTo(20 / 0.6);
    expect(meterGain(17, 'iron')).toBeCloseTo(10);
  });

  it('faints at 100 and never goes over', () => {
    let m = freshMeter(90);
    m = addFart(m, 40, 'faceSitSquat', 'average');
    expect(m.meter).toBe(100);
    expect(fainted(m)).toBe(true);
  });

  it('counts a session fart at the session share (LC balance)', () => {
    expect(sessionGain(20, 'average')).toBeCloseTo(20 * SESSION_METER);
    expect(addFart(freshMeter(0), 20, 'faceSitSquat', 'glass').meter).toBeCloseTo((20 / 0.6) * SESSION_METER);
  });

  it('recovers only after a pause, and builds up in a box', () => {
    let m = addFart(freshMeter(0), 30, 'faceSitSquat', 'average');
    const after = tickMeter(m, RECOVER_AFTER - 1);
    expect(after.meter).toBeCloseTo(30 * SESSION_METER);
    m = tickMeter(after, 3);
    expect(m.meter).toBeLessThan(30 * SESSION_METER);
    const box = addFart(freshMeter(0), 10, 'fartBox', 'average');
    expect(tickMeter(box, 2).meter).toBeGreaterThan(box.meter);
  });
});

describe('the bar (GAME_PLAN 7)', () => {
  it('has symmetric zones that widen with gas', () => {
    const full = zonesFor(100);
    const low = zonesFor(10);
    expect(full.deadly).toBeGreaterThan(low.deadly);
    expect(full.strong).toBeGreaterThan(low.strong);
    expect(zoneAt(0.5, full)).toBe('deadly');
    expect(zoneAt(0.5 + full.strong - 0.001, full)).toBe('strong');
    expect(zoneAt(0.5 - full.strong + 0.001, full)).toBe('strong');
    expect(zoneAt(0.02, full)).toBe('dud');
    expect(zoneAt(0.98, full)).toBe('dud');
  });

  it('halves the zones for a run', () => {
    expect(zonesFor(80, true).strong).toBeCloseTo(zonesFor(80).strong / 2);
  });

  it('sweeps left and right and speeds up', () => {
    expect(cursorAt(0, 1)).toBe(0);
    expect(cursorAt(0.5, 1)).toBeCloseTo(0.5);
    expect(cursorAt(1, 1)).toBeCloseTo(1);
    expect(cursorAt(1.5, 1)).toBeCloseTo(0.5);
    expect(periodFor(5)).toBeLessThan(periodFor(0));
    expect(periodFor(100)).toBeGreaterThanOrEqual(0.55);
  });

  it('drops a hit she cannot afford and knows when she is empty', () => {
    expect(affordable('deadly', 30)).toBe('deadly');
    expect(affordable('deadly', HITS.deadly.gas - 0.1)).toBe('strong');
    expect(affordable('strong', HITS.normal.gas - 0.1)).toBe('weak');
    expect(affordable('weak', HITS.dud.gas - 0.1)).toBeNull();
    expect(outOfGas(HITS.dud.gas - 0.1)).toBe(true);
    expect(outOfGas(HITS.dud.gas)).toBe(false);
  });

  it('starts runs on strong and deadly hits only', () => {
    expect(startsRun('strong')).toBe(true);
    expect(startsRun('deadly')).toBe(true);
    expect(startsRun('normal')).toBe(false);
  });

  it('turns hits into kinds, leaning to her food', () => {
    const r = rand(3);
    expect(kindFor('dud', null, r)).toBe('silent');
    const kinds = new Set(Array.from({ length: 200 }, () => kindFor('normal', 'eggs', r)));
    expect(kinds.has('silent')).toBe(true);
    for (let i = 0; i < 50; i++) expect(['deadly', 'long']).toContain(kindFor('deadly', 'beans', r));
  });
});

describe('food, gas and time (GAME_PLAN 6)', () => {
  it('stocks 4 to 6 different foods a day, the same for the same day', () => {
    for (let d = 1; d < 20; d++) {
      const f = fridgeFor(d, 7);
      expect(f.length).toBeGreaterThanOrEqual(4);
      expect(f.length).toBeLessThanOrEqual(6);
      expect(new Set(f).size).toBe(f.length);
      expect(fridgeFor(d, 7)).toEqual(f);
    }
  });

  it('restocks at 07:00', () => {
    expect(stockDay(6 * 60)).toBe(0);
    expect(stockDay(7 * 60)).toBe(1);
    const s = restock(save());
    expect(s.fridgeDay).toBe(1);
    expect(s.fridge.length).toBeGreaterThanOrEqual(4);
  });

  it('restocks again once or twice during the day, different foods, never more than six (GAME_FEEDBACK 5)', () => {
    let twice = 0;
    for (let d = 1; d <= 60; d++) {
      const at = dayRestocks(d, 7);
      expect(at.length === 1 || at.length === 2).toBe(true);
      if (at.length === 2) {
        twice++;
        expect(at[1]! - at[0]!).toBeGreaterThanOrEqual(120);
      }
      for (const m of at) expect(m >= 600 && m <= 1200).toBe(true);
      expect(dayRestocks(d, 7)).toEqual(at);
    }
    expect(twice).toBeGreaterThan(10);
    expect(twice).toBeLessThan(50);
    const s = { ...restock(save()), time: 3 * 1440 + 1200, fridge: ['beans'] as ('beans' | 'curry')[] };
    const full = dayRestock(s, 3 * 1440 + 599);
    expect(full.restocked).toBe(true);
    expect(full.save.fridge.length).toBeGreaterThanOrEqual(3);
    expect(full.save.fridge.length).toBeLessThanOrEqual(6);
    expect(new Set(full.save.fridge).size).toBe(full.save.fridge.length);
    // No restock in the window, or a fridge already full: nothing.
    expect(dayRestock(s, s.time).restocked).toBe(false);
    expect(dayRestock({ ...s, fridge: ['beans', 'eggs', 'curry', 'shake', 'garlic', 'fizzy'] }, 3 * 1440 + 599).restocked).toBe(false);
  });

  it('feeds her: gas arrives after the delay, favourites lift her mood more, the refused food stays', () => {
    let s = restock(save());
    s = { ...s, fridge: ['beans', 'curry', 'eggs'] };
    const beans = feed(s, 'beans', SOPHIE_TASTE);
    expect(beans.ok).toBe(true);
    if (!beans.ok) return;
    expect(beans.save.fridge).toEqual(['curry', 'eggs']);
    expect(pending(beans.save.girls.sophie).gas).toBe(35);
    const before = beans.save.girls.sophie.gas;
    const early = digest(beans.save.girls.sophie, beans.save.time, beans.save.time + 60);
    expect(early.gas).toBeCloseTo(before + 2);
    const late = digest(beans.save.girls.sophie, beans.save.time, beans.save.time + 181);
    expect(late.gas).toBeGreaterThan(before + 35);
    expect(late.flavour).toBe('beans');
    const curry = feed(beans.save, 'curry', SOPHIE_TASTE);
    expect(curry.ok && curry.favourite).toBe(true);
    const eggs = feed(beans.save, 'eggs', SOPHIE_TASTE);
    expect(eggs.ok).toBe(false);
    expect(eggs.save.fridge).toContain('eggs');
  });

  it('drains his meter and moves the clock', () => {
    const s = { ...save(), meter: 50 };
    const later = advance(s, 120);
    expect(later.meter).toBeCloseTo(38);
    expect(later.time).toBe(s.time + 120);
  });
});

describe('random farts in free roam (GAME_PLAN 4.1)', () => {
  it('needs gas and a gap', () => {
    expect(fartChancePerMinute(5)).toBe(0);
    expect(fartChancePerMinute(100)).toBeGreaterThan(fartChancePerMinute(40));
    expect(rollFart(100, 5, 2, () => 0)).toBe(false);
    expect(rollFart(100, 5, 20, () => 0)).toBe(true);
    expect(rollFart(100, 5, 20, () => 0.999)).toBe(false);
  });

  it('a sniff raises his meter a little and a happy, gassy girl wants more', () => {
    const g = { gas: WANT_MORE_GAS, mood: 60, digesting: [], flavour: null };
    expect(sniffGain(g, 'average')).toBeCloseTo(4);
    expect(wantsMore(g)).toBe(true);
    expect(wantsMore({ ...g, mood: 30 })).toBe(false);
    expect(wantsMore({ ...g, gas: WANT_MORE_GAS - 1 })).toBe(false);
  });
});

describe('clock, randomness and saves', () => {
  it('formats the clock', () => {
    expect(clockText(8 * 60 + 5)).toBe('08:05');
    expect(dayText(1440 * 2 + 10)).toBe('Day 3 · Wed');
    expect(timeOfDay(8 * 60)).toBe('morning');
    expect(timeOfDay(23 * 60)).toBe('night');
  });

  it('draws weighted picks and repeats with a seed', () => {
    const a = rand(5);
    const b = rand(5);
    expect(a()).toBe(b());
    expect(weighted([['x', 0], ['y', 1]], rand(1))).toBe('y');
    expect(weighted([['x', 0]], rand(1))).toBeNull();
  });

  it('round-trips a save and refuses a broken one', () => {
    const s = save();
    expect(parseSave(JSON.parse(JSON.stringify(s)))).toEqual(s);
    expect(parseSave({ ...s, version: 3 })).toBeNull();
    expect(parseSave({ ...s, tolerance: 'huge' })).toBeNull();
    expect(parseSave(null)).toBeNull();
  });
});
