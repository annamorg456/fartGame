import { describe, expect, it } from 'vitest';
import { GIRL_IDS } from './contracts.ts';
import { advance, digestAll, feed, withGirl } from './gas.ts';
import { DEFAULT_LOOK, migrateV1, newSave, parseSave } from './save.ts';
import { applySession, emptyRecord, recordFart } from './session.ts';
import type { SaveStateV1 } from './types.ts';

const save = () => newSave({ him: DEFAULT_LOOK, tolerance: 'average', dress: 'dressed', seed: 11 });

describe('the save, version 2 (every girl)', () => {
  it('starts every girl, the sister without gas', () => {
    const s = save();
    expect(s.version).toBe(2);
    for (const id of GIRL_IDS) expect(s.girls[id]).toBeDefined();
    expect(s.girls.chiara.gas).toBe(0);
    expect(s.girls.sophie.gas).toBeGreaterThan(0);
  });

  it('migrates an S1 save (Sophie only) and keeps her state', () => {
    const { girls: _g, version: _v, ...rest } = save();
    const v1: SaveStateV1 = { ...rest, version: 1, sophie: { gas: 77, mood: 81, digesting: [{ food: 'beans', readyAt: 600, gas: 35 }], flavour: 'curry' } };
    const s = parseSave(JSON.parse(JSON.stringify(v1)));
    expect(s?.version).toBe(2);
    expect(s?.girls.sophie.gas).toBe(77);
    expect(s?.girls.sophie.digesting).toHaveLength(1);
    expect(s?.girls.kiki.gas).toBeGreaterThan(0);
    expect(migrateV1(v1).him.name).toBe(v1.him.name);
  });

  it('refuses a broken girl and fills a missing one', () => {
    const s = save();
    expect(parseSave({ ...s, girls: { ...s.girls, maya: { gas: 'x' } } })).toBeNull();
    const { maya: _m, ...four } = s.girls;
    expect(parseSave({ ...s, girls: four })?.girls.maya.gas).toBeGreaterThan(0);
    expect(parseSave({ ...s, girls: undefined })).toBeNull();
  });
});

describe('gas for every girl', () => {
  it('digests and regenerates everyone but the sister', () => {
    const s = advance(save(), 120);
    expect(s.girls.kiki.gas).toBeCloseTo(save().girls.kiki.gas + 4);
    expect(s.girls.chiara.gas).toBe(0);
    const same = digestAll(s.girls, 100, 100);
    expect(same).toBe(s.girls);
  });

  it('feeds the girl it is given; the sister only gets the mood', () => {
    const s = save();
    const kiki = feed({ ...s, fridge: ['beans', 'cheese'] }, 'beans', { favourites: ['beans'], refuses: 'eggs' }, 'kiki');
    expect(kiki.ok).toBe(true);
    expect(kiki.save.girls.kiki.digesting).toHaveLength(1);
    expect(kiki.save.girls.sophie.digesting).toHaveLength(0);
    const sis = feed({ ...s, fridge: ['cheese'] }, 'cheese', { favourites: [], refuses: 'eggs' }, 'chiara');
    expect(sis.ok).toBe(true);
    expect(sis.save.girls.chiara.digesting).toHaveLength(0);
    expect(sis.save.girls.chiara.mood).toBeGreaterThan(s.girls.chiara.mood);
    expect(withGirl(s, 'maya', (g) => ({ ...g, mood: 99 })).girls.maya.mood).toBe(99);
  });

  it('a two-girl session spends each girl her own gas and lifts both moods', () => {
    let rec = emptyRecord();
    rec = recordFart(rec, 'strong', 'long', 20, 1, 12);
    rec = recordFart(rec, 'normal', 'puff', 10, 1, 8);
    const { save: next, result } = applySession(save(), rec, 'fainted', 100, [{ id: 'kiki', gasUsed: 12 }, { id: 'elena', gasUsed: 8 }]);
    expect(next.girls.kiki.gas).toBe(save().girls.kiki.gas - 12);
    expect(next.girls.elena.gas).toBe(save().girls.elena.gas - 8);
    expect(next.girls.sophie.gas).toBe(save().girls.sophie.gas);
    expect(result.moods?.map((m) => m.id)).toEqual(['kiki', 'elena']);
    expect(result.moodAfter).toBe(Math.min(100, save().girls.kiki.mood + 12));
  });
});
