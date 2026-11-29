import { describe, expect, it } from 'vitest';
import { FART_GIRL_IDS, GIRL_IDS, type GirlId } from './contracts.ts';
import { DAY } from './clock.ts';
import { calendar, type DayState, endDay, isWeekend, periodAt, planDay, slotAt, visitsOn, wakeTime, weekdayOf } from './day.ts';
import type { GirlState } from './types.ts';

const girl = (gas: number, mood: number): GirlState => ({ gas, mood, digesting: [], flavour: null });

describe('periods and the week', () => {
  it('splits the day at the contract times', () => {
    expect(periodAt(5 * 60)).toBe('night');
    expect(periodAt(6 * 60)).toBe('morning');
    expect(periodAt(11 * 60)).toBe('day');
    expect(periodAt(17 * 60)).toBe('evening');
    expect(periodAt(22 * 60)).toBe('night');
    expect(periodAt(23 * 60 + 59)).toBe('night');
  });
  it('day 1 is a Monday and days 6 and 7 are the weekend', () => {
    expect(weekdayOf(1)).toBe(0);
    expect(weekdayOf(7)).toBe(6);
    expect(weekdayOf(8)).toBe(0);
    expect([1, 2, 3, 4, 5].map(isWeekend)).toEqual([false, false, false, false, false]);
    expect(isWeekend(6) && isWeekend(7) && isWeekend(13)).toBe(true);
    expect(calendar(DAY * 5 + 600)).toMatchObject({ day: 6, weekday: 5, weekend: true, period: 'morning' });
  });
});

describe('a girl\'s day', () => {
  it('covers the whole day without gaps, starting and ending asleep (residents)', () => {
    for (let day = 1; day <= 14; day++) {
      for (const id of ['sophie', 'chiara'] as GirlId[]) {
        const plan = planDay(id, day, 7);
        expect(plan[0]!.from).toBe(0);
        expect(plan.at(-1)!.to).toBe(DAY);
        for (let i = 1; i < plan.length; i++) expect(plan[i]!.from).toBe(plan[i - 1]!.to);
        expect(plan[0]!.activity).toBe('sleep');
        expect(plan.at(-1)!.activity).toBe('sleep');
        for (const s of plan) expect(s.to).toBeGreaterThan(s.from);
      }
    }
  });
  it('puts the sister to bed in her own room upstairs (W1), everyone else in the main bedroom', () => {
    for (let day = 1; day <= 7; day++) {
      const rooms = (id: GirlId, a: string) => [...new Set(planDay(id, day, 5).filter((s) => s.activity === a).map((s) => s.room))];
      expect(rooms('chiara', 'sleep')).toEqual(['chiara_room']);
      expect(rooms('sophie', 'sleep')).toEqual(['bedroom']);
      for (const r of rooms('chiara', 'bed_phone')) expect(r).toBe('chiara_room');
      for (const r of rooms('sophie', 'bed_phone')) expect(r).toBe('bedroom');
    }
  });
  it('is the same for the same day and seed, and differs between days', () => {
    expect(planDay('sophie', 3, 42)).toEqual(planDay('sophie', 3, 42));
    expect(planDay('sophie', 3, 42)).not.toEqual(planDay('sophie', 4, 42));
  });
  it('never repeats an activity twice running', () => {
    for (let day = 1; day <= 14; day++) {
      const plan = planDay('sophie', day, 3);
      for (let i = 1; i < plan.length; i++) expect(plan[i]!.activity).not.toBe(plan[i - 1]!.activity);
    }
  });
  it('cooks at meal times more than at other hours', () => {
    let meal = 0;
    let other = 0;
    for (let day = 1; day <= 60; day++) {
      const plan = planDay('sophie', day, 11);
      for (let m = 0; m < DAY; m += 10) {
        if (slotAt(plan, m).activity !== 'cook') continue;
        if ((m >= 420 && m < 570) || (m >= 720 && m < 840) || (m >= 1080 && m < 1230)) meal++;
        else other++;
      }
    }
    // Meal windows are a third of the waking day; cooking should lean clearly into them.
    expect(meal).toBeGreaterThan(other);
  });
  it('has the friends away unless they visit', () => {
    const plan = planDay('kiki', 2, 5, []);
    expect(plan).toEqual([{ from: 0, to: DAY, activity: 'away', room: null }]);
    const visit = { girl: 'kiki' as const, from: 1100, to: 1300 };
    const p2 = planDay('kiki', 2, 5, [visit]);
    expect(slotAt(p2, 1000).activity).toBe('away');
    expect(slotAt(p2, 1150).activity).not.toBe('away');
    expect(slotAt(p2, 1310).activity).toBe('away');
  });
  it('puts the sister and Sophie out sometimes on weekdays, never on weekends', () => {
    let weekdayOut = 0;
    let weekendOut = 0;
    for (let day = 1; day <= 70; day++) {
      const out = planDay('chiara', day, 9).some((s) => s.activity === 'away');
      if (isWeekend(day)) weekendOut += out ? 1 : 0;
      else weekdayOut += out ? 1 : 0;
    }
    expect(weekdayOut).toBeGreaterThan(10);
    expect(weekendOut).toBe(0);
  });
});

describe('visits', () => {
  it('only brings the allowed friends, in the visit windows, more on weekends', () => {
    expect(visitsOn(3, 1, [])).toEqual([]);
    let weekday = 0;
    let weekend = 0;
    for (let day = 1; day <= 140; day++) {
      const vs = visitsOn(day, 1, GIRL_IDS);
      for (const v of vs) {
        expect(['kiki', 'elena', 'maya']).toContain(v.girl);
        expect(v.to).toBeGreaterThan(v.from);
        expect(v.to).toBeLessThan(DAY);
      }
      if (isWeekend(day)) weekend += vs.length;
      else weekday += vs.length;
    }
    // Per day: weekends (2 of 7 days) bring more friends per day than weekdays.
    expect(weekend / 40).toBeGreaterThan(weekday / 100);
    expect(visitsOn(9, 1, ['kiki']).every((v) => v.girl === 'kiki')).toBe(true);
  });
});

describe('the day\'s end', () => {
  const state = (time: number): DayState => ({
    time, meter: 64, fridge: [], fridgeDay: 0, seed: 77,
    girls: Object.fromEntries(GIRL_IDS.map((id) => [id, girl(20, 90)])) as Record<GirlId, GirlState>,
  });
  it('wakes him at 08:00 the next day, or the same day after midnight', () => {
    expect(wakeTime(23 * 60)).toBe(DAY + 480);
    expect(wakeTime(DAY + 60)).toBe(DAY + 480);
    expect(wakeTime(DAY + 22 * 60)).toBe(2 * DAY + 480);
  });
  it('digests the night, empties his meter, restocks the fridge, settles moods', () => {
    const s0 = state(23 * 60);
    s0.girls.sophie = { gas: 20, mood: 90, digesting: [{ food: 'beans', readyAt: 23 * 60 + 180, gas: 35 }], flavour: null };
    const s = endDay(s0, { sophie: 60 });
    expect(s.time).toBe(DAY + 480);
    expect(s.meter).toBe(0);
    expect(s.fridge.length).toBeGreaterThanOrEqual(4);
    expect(s.fridgeDay).toBe(2);
    // 9 h of regen (2/h) plus the beans.
    expect(s.girls.sophie.gas).toBeCloseTo(20 + 18 + 35, 5);
    expect(s.girls.sophie.flavour).toBe('beans');
    expect(s.girls.sophie.mood).toBeLessThan(90);
    expect(s.girls.sophie.mood).toBeGreaterThan(60);
    // No baseline given: the mood stays.
    expect(s.girls.kiki.mood).toBe(90);
    // The sister never farts: no gas comes back to her overnight.
    expect(s.girls.chiara.gas).toBe(s0.girls.chiara.gas);
    for (const id of FART_GIRL_IDS) expect(s.girls[id].gas).toBeLessThanOrEqual(100);
  });
});
