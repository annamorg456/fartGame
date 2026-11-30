// The house's light through the day (the user, 2026-11-30: "make the house and everything have a day night cycle,
// currently it's always night no matter the time"): the three baked lights (night, evening, day) blended by the clock.
// Before dawn the night; the dawn 05:30 to 07:30; daylight; the low sun from 16:30, golden by 18:00; the night from 19:15,
// full by 20:45. The outside of the windows and the exposure go along. A fixed look in the settings holds one. Pure.
import { minuteOfDay } from './clock.ts';

/** A baked light of the house. */
export type HousePeriod = 'night' | 'evening' | 'day';

/** Two baked lights and how far it has gone from the one to the other (0 to 1). */
export interface HouseLight {
  from: HousePeriod;
  to: HousePeriod;
  mix: number;
  /** A sunrise's warmth over the outside (0 to 1). */
  dawn: number;
}

/** The setting: the clock's light (the default), or one look held. */
export type LightingLook = 'cycle' | HousePeriod;

const at = (h: number, m = 0): number => h * 60 + m;

/** The changes of a day (minutes): from one light to the next between the two times. */
export const CHANGES: ReadonlyArray<{ from: HousePeriod; to: HousePeriod; start: number; end: number }> = [
  { from: 'night', to: 'day', start: at(5, 30), end: at(7, 30) },
  { from: 'day', to: 'evening', start: at(16, 30), end: at(18) },
  { from: 'evening', to: 'night', start: at(19, 15), end: at(20, 45) },
];

const smooth = (k: number): number => k * k * (3 - 2 * k);

export const held = (period: HousePeriod): HouseLight => ({ from: period, to: period, mix: 0, dawn: 0 });

/** The light at a game time (minutes since day 1, 00:00) under a look. */
export function lightAt(time: number, look: LightingLook = 'cycle'): HouseLight {
  if (look !== 'cycle') return held(look);
  const m = minuteOfDay(time);
  let now: HousePeriod = 'night';
  for (const c of CHANGES) {
    if (m < c.start) break;
    if (m < c.end) {
      const k = (m - c.start) / (c.end - c.start);
      return { from: c.from, to: c.to, mix: smooth(k), dawn: c.from === 'night' ? Math.sin(Math.PI * k) : 0 };
    }
    now = c.to;
  }
  return held(now);
}

/** The light it mostly is. */
export const mainPeriod = (l: HouseLight): HousePeriod => (l.mix < 0.5 ? l.from : l.to);

/** The baked lights it needs. */
export const periodsOf = (l: HouseLight): HousePeriod[] => (l.from === l.to || l.mix <= 0 ? [l.from] : l.mix >= 1 ? [l.to] : [l.from, l.to]);
