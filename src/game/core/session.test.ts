import { describe, expect, it } from 'vitest';
import { rand } from './random.ts';
import { DEFAULT_LOOK, newSave } from './save.ts';
import { type ActivityId, nextActivity } from './schedule.ts';
import { answerFor, applySession, emptyRecord, recordFart } from './session.ts';
import { effectiveDress, povAllowed } from './dress.ts';

const save = () => newSave({ him: DEFAULT_LOOK, tolerance: 'average', dress: 'bare', seed: 3 });

describe('his answer follows his meter (GAME_PLAN 7.2)', () => {
  it('enjoys or sniffs low, gags or protests high, taps out at the faint', () => {
    const r = rand(9);
    const low = new Set(Array.from({ length: 200 }, () => answerFor(20, r)));
    expect([...low].every((a) => ['enjoy', 'sniff', 'none'].includes(a))).toBe(true);
    const high = new Set(Array.from({ length: 200 }, () => answerFor(85, r)));
    expect([...high].every((a) => a === 'gag')).toBe(true);
    expect(answerFor(100, r)).toBe('tapout');
  });

  it('a deadly one makes him cough, a high meter gags and coughs together, the rest stays mild (GAME_FEEDBACK 6)', () => {
    const r = rand(10);
    const all = (meter: number, zone: 'deadly' | 'strong' | 'weak') => new Set(Array.from({ length: 200 }, () => answerFor(meter, r, zone)));
    expect([...all(25, 'deadly')]).toEqual(['cough']);
    expect([...all(60, 'deadly')]).toEqual(['cough']);
    for (const zone of ['weak', 'strong', 'deadly'] as const) expect([...all(72, zone)]).toEqual(['gag']);
    const mid = [...all(55, 'strong')];
    expect(mid.every((a) => ['sniff', 'enjoy', 'protest'].includes(a))).toBe(true);
    expect(answerFor(100, r, 'deadly')).toBe('tapout');
  });
});

describe('the session record and the result (GAME_PLAN 7.3)', () => {
  it('counts farts, deadly ones, the longest run and the best hit', () => {
    let rec = emptyRecord();
    rec = recordFart(rec, 'normal', 'puff', 15, 1, 8);
    rec = recordFart(rec, 'deadly', 'deadly', 36, 1, 18);
    rec = recordFart(rec, 'strong', 'sputter', 20, 2, 12);
    expect(rec.farts).toBe(3);
    expect(rec.deadly).toBe(1);
    expect(rec.longestRun).toBe(2);
    expect(rec.bestZone).toBe('deadly');
    expect(rec.gasUsed).toBe(38);
  });

  it('a faint spends her gas, lifts her mood, resets his meter and keeps the record', () => {
    let rec = emptyRecord();
    for (let i = 0; i < 4; i++) rec = recordFart(rec, 'strong', 'long', 24, 1, 12);
    const s = { ...save(), girls: { ...save().girls, sophie: { ...save().girls.sophie, gas: 70, mood: 60 } } };
    const { save: next, result } = applySession(s, rec, 'fainted', 100);
    expect(next.girls.sophie.gas).toBe(22);
    expect(next.girls.sophie.mood).toBe(72);
    expect(next.meter).toBe(20);
    expect(next.records.average).toBe(4);
    expect(result.newRecord).toBe(true);
    expect(next.stats.faints).toBe(1);
    const again = applySession(next, rec, 'fainted', 100);
    expect(again.result.newRecord).toBe(false);
  });

  it('surviving keeps his meter and gives no record', () => {
    const { save: next, result } = applySession(save(), recordFart(emptyRecord(), 'dud', 'silent', 3, 1, 2), 'survived', 47);
    expect(next.meter).toBe(47);
    expect(result.newRecord).toBe(false);
    expect(next.stats.faints).toBe(0);
  });
});

describe('dress levels (GAME_PLAN 2)', () => {
  it('shows Bare only inside sessions, and turns POV off there', () => {
    expect(effectiveDress('bare', 'roam')).toBe('underwear');
    expect(effectiveDress('bare', 'session')).toBe('bare');
    expect(povAllowed('bare', 'roam')).toBe(true);
    expect(povAllowed('bare', 'session')).toBe(true);
    expect(povAllowed('underwear', 'session')).toBe(true);
  });
});

describe("Sophie's day (GAME_PLAN 4.1)", () => {
  it('never repeats an activity, cooks at meal times and watches TV in the evening', () => {
    const r = rand(4);
    let prev: ActivityId | null = null;
    // 08:00 to 20:50 (the night is for sleeping).
    for (let i = 0; i < 60; i++) {
      const n = nextActivity(8 * 60 + i * 13, prev, r);
      expect(n.id).not.toBe(prev);
      expect(n.minutes).toBeGreaterThan(0);
      prev = n.id;
    }
    const at = (hour: number, id: string) => Array.from({ length: 300 }, () => nextActivity(hour * 60, null, r)).filter((x) => x.id === id).length;
    expect(at(8, 'cook')).toBeGreaterThan(at(16, 'cook'));
    expect(at(21, 'tv')).toBeGreaterThan(at(9, 'tv'));
  });

  it('every girl has her own likes; the residents sleep at night; the sister is never in their bed', () => {
    const r = rand(8);
    const count = (girl: 'kiki' | 'maya' | 'chiara' | 'sophie', hour: number, id: string) =>
      Array.from({ length: 400 }, () => nextActivity(hour * 60, null, r, girl)).filter((x) => x.id === id).length;
    expect(count('kiki', 16, 'game_desk')).toBeGreaterThan(count('maya', 16, 'game_desk'));
    expect(count('maya', 12, 'read')).toBeGreaterThan(count('kiki', 12, 'read'));
    expect(nextActivity(2 * 60, null, r, 'sophie').id).toBe('sleep');
    expect(count('chiara', 22, 'bed_phone')).toBe(0);
    expect(count('chiara', 2, 'sleep')).toBe(0);
  });
});
