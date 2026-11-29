import { describe, expect, it } from 'vitest';
import { SOPHIE_TASTE } from '../data/foods.ts';
import { stockDay, restock, withGirl } from './gas.ts';
import { DEFAULT_LOOK, START_TIME } from './save.ts';
import {
  atLeast, digestNow, freshSave, type NewGameChoice, TUTORIAL_FRIDGE_SIZE, TUTORIAL_START_GAS, TUTORIAL_TOLERANCE, tutorialFridge, tutorialSave,
} from './tutorialSave.ts';

const CHOICE: NewGameChoice = { him: { ...DEFAULT_LOOK, name: 'Theo', face: 2 }, tolerance: 'tough', dress: 'underwear' };

describe('the tutorial save', () => {
  it('keeps his look and dress level, forces Glass nose, Sophie nearly empty', () => {
    const s = tutorialSave(CHOICE, SOPHIE_TASTE, 7);
    expect(s.him).toEqual(CHOICE.him);
    expect(s.dress).toBe('underwear');
    expect(s.tolerance).toBe(TUTORIAL_TOLERANCE);
    expect(s.girls.sophie.gas).toBe(TUTORIAL_START_GAS);
    expect(s.time).toBe(START_TIME);
  });

  it('stocks the fridge with foods she eats (favourites first, never the refused one), not replaced by the morning restock', () => {
    const fridge = tutorialFridge(SOPHIE_TASTE);
    expect(fridge).toHaveLength(TUTORIAL_FRIDGE_SIZE);
    expect(fridge.slice(0, SOPHIE_TASTE.favourites.length)).toEqual([...SOPHIE_TASTE.favourites]);
    expect(fridge).not.toContain(SOPHIE_TASTE.refuses);
    const s = tutorialSave(CHOICE, SOPHIE_TASTE, 7);
    expect(s.fridge).toEqual(fridge);
    expect(s.fridgeDay).toBe(stockDay(s.time));
    expect(restock(s)).toBe(s);
  });
});

describe('the fresh save after the tutorial', () => {
  it('is a new game from the creator alone: day 1, 08:00, nothing counted', () => {
    // A tutorial save that went through everything (fed, sniffed, a faint, a record, time passed, his meter up).
    let played = tutorialSave(CHOICE, SOPHIE_TASTE, 7);
    played = { ...played, time: played.time + 95, meter: 64, records: { glass: 5 }, stats: { sessions: 1, faints: 1, sniffs: 1, fed: 1 } };
    played = withGirl(played, 'sophie', (g) => ({ ...g, gas: 20, mood: 90, flavour: 'curry' }));
    const fresh = freshSave(CHOICE, 99);
    expect(fresh.time).toBe(START_TIME);
    expect(fresh.meter).toBe(0);
    expect(fresh.stats).toEqual({ sessions: 0, faints: 0, sniffs: 0, fed: 0 });
    expect(fresh.records).toEqual({});
    expect(fresh.tolerance).toBe('tough');
    expect(fresh.dress).toBe('underwear');
    expect(fresh.him).toEqual(CHOICE.him);
    expect(fresh.him).not.toBe(CHOICE.him);
    expect(fresh.girls.sophie.flavour).toBeNull();
    expect(fresh.seed).toBe(99);
    expect(played.stats.faints).toBe(1);
  });
});

describe('forcing her gas', () => {
  it('digests everything now: the gas, the last food\'s flavour, nothing left pending', () => {
    const g = { gas: 8, mood: 70, flavour: null, digesting: [{ food: 'curry' as const, readyAt: 600, gas: 30 }, { food: 'beans' as const, readyAt: 660, gas: 35 }] };
    const d = digestNow(g);
    expect(d.gas).toBe(73);
    expect(d.flavour).toBe('beans');
    expect(d.digesting).toEqual([]);
    expect(digestNow(d)).toBe(d);
    expect(digestNow({ ...g, gas: 90 }).gas).toBe(100);
  });

  it('raises gas and mood to at least the given values, never lowers them', () => {
    const g = { gas: 30, mood: 80, flavour: null, digesting: [] };
    expect(atLeast(g, 70, 75)).toMatchObject({ gas: 70, mood: 80 });
    expect(atLeast({ ...g, gas: 90 }, 70)).toEqual({ ...g, gas: 90 });
    expect(atLeast(g, 150, 150)).toMatchObject({ gas: 100, mood: 100 });
  });
});
