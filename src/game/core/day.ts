// The day's rules (docs/GAME_PLAN.md §4.1, §9.1; GAME_LANES LA 1): the four periods (the contract's
// TIME_OF_DAY_START), weekdays and weekends, each girl's plan for a day (data/schedules.ts: what she does when, and
// where), who is home (Sophie and Chiara live there and go out now and then; the friends drop by on some evenings and
// weekend afternoons), and the day's end (sleep: the night's digestion, his meter drained, the fridge restocked, moods
// settling). Pure and seeded: the same day and seed always give the same plan.
import { type ActivityId, GIRL_IDS, type GirlId, type RoomId, SISTER, TIME_OF_DAY_START, type TimeOfDay } from './contracts.ts';
import { DAY, dayOf, minuteOfDay } from './clock.ts';
import { digest, fridgeFor, stockDay } from './gas.ts';
import { between, rand, type Rand, seedOf, weighted } from './random.ts';
import type { FoodId, GirlState } from './types.ts';
import { ACTIVITY_MINUTES, ACTIVITY_ROOM, DAY_ACTIVITIES, GIRL_DAYS, MEALS, PERIOD_WEIGHTS, VISIT_WINDOWS } from '../data/schedules.ts';

const PERIODS: readonly TimeOfDay[] = ['morning', 'day', 'evening', 'night'];

/** The period at a minute of the day (night runs past midnight to the morning's start). */
export function periodAt(minute: number): TimeOfDay {
  const m = ((minute % DAY) + DAY) % DAY;
  let out: TimeOfDay = 'night';
  for (const p of PERIODS) if (m >= TIME_OF_DAY_START[p]) out = p;
  return m < TIME_OF_DAY_START.morning ? 'night' : out;
}

/** The period at a game time. */
export const periodOf = (time: number): TimeOfDay => periodAt(minuteOfDay(time));

/** 0 = Monday … 6 = Sunday (day 1 is a Monday). */
export const weekdayOf = (day: number): number => (((day - 1) % 7) + 7) % 7;
export const isWeekend = (day: number): boolean => weekdayOf(day) >= 5;
const kindOf = (day: number): 'weekday' | 'weekend' => (isWeekend(day) ? 'weekend' : 'weekday');

/** The minute of the day the period after `p` starts (night ends at the next morning). */
export function periodEnd(p: TimeOfDay): number {
  const i = PERIODS.indexOf(p);
  return i === PERIODS.length - 1 ? DAY + TIME_OF_DAY_START.morning : TIME_OF_DAY_START[PERIODS[i + 1]!];
}

// ---- Visits ----

export interface Visit {
  girl: GirlId;
  /** Minute of the day she arrives and leaves. */
  from: number;
  to: number;
}

/**
 * The friends who drop by on `day` (only those in `allowed`, the story's unlocked ones): each rolls her chance for a
 * weekday evening or a weekend afternoon; a visit ends before her bedtime.
 */
export function visitsOn(day: number, seed: number, allowed: readonly GirlId[]): Visit[] {
  const kind = kindOf(day);
  const out: Visit[] = [];
  for (const girl of GIRL_IDS) {
    const d = GIRL_DAYS[girl];
    if (d.lives || !d.visit || !allowed.includes(girl)) continue;
    const r = rand(seedOf('visit', girl, day, seed));
    if (r() >= d.visit[kind]) continue;
    const w = VISIT_WINDOWS[kind];
    const from = Math.round(between(r, w.arrive[0], w.arrive[1]) / 5) * 5;
    const to = Math.min(DAY - 15, from + Math.round(between(r, w.stay[0], w.stay[1]) / 5) * 5);
    out.push({ girl, from, to });
  }
  return out;
}

// ---- A girl's plan for a day ----

export interface DaySlot {
  /** Minute of the day it starts and ends ([from, to)). */
  from: number;
  to: number;
  activity: ActivityId;
  room: RoomId | null;
}

const inMeal = (m: number): boolean => MEALS.some(([a, b]) => m >= a && m < b);

function pickActivity(girl: GirlId, minute: number, weekend: boolean, prev: ActivityId | null, r: Rand): ActivityId {
  const base = PERIOD_WEIGHTS[weekend ? 'weekend' : 'weekday'][periodAt(minute)];
  const likes = GIRL_DAYS[girl].likes;
  const meal = inMeal(minute);
  const rows = DAY_ACTIVITIES.map((a) => {
    let w = (base[a] ?? 0) * (likes[a] ?? 1);
    if (meal && (a === 'cook' || a === 'eat')) w *= 2.5;
    // The fridge or the window twice running reads as a glitch; any activity twice running is dull.
    if (a === prev) w = 0;
    return [a, w] as const;
  });
  return weighted(rows, r) ?? 'phone';
}

/** The room she sleeps in (W1: the sister has her own upstairs; everyone else the main bedroom). */
const bedroomOf = (girl: GirlId): RoomId => GIRL_DAYS[girl].bedroom ?? 'bedroom';

/** Fills [from, to) with activities (the last one cut at `to`). */
function fill(girl: GirlId, from: number, to: number, weekend: boolean, r: Rand, out: DaySlot[]): void {
  let t = from;
  let prev: ActivityId | null = out.at(-1)?.activity ?? null;
  while (t < to) {
    const activity = pickActivity(girl, t, weekend, prev, r);
    const [lo, hi] = ACTIVITY_MINUTES[activity];
    let end = Math.min(to, t + Math.max(5, Math.round(between(r, lo, hi))));
    if (to - end < 5) end = to;
    out.push({ from: t, to: end, activity, room: activity === 'bed_phone' ? bedroomOf(girl) : ACTIVITY_ROOM[activity] });
    prev = activity;
    t = end;
  }
}

/** Joins neighbours with the same activity (an 'away' cut in two by a period edge). */
function merge(slots: DaySlot[]): DaySlot[] {
  const out: DaySlot[] = [];
  for (const s of slots) {
    const last = out.at(-1);
    if (last && last.activity === s.activity && last.to === s.from) last.to = s.to;
    else out.push({ ...s });
  }
  return out;
}

/**
 * Her day from 00:00 to 24:00: asleep until she wakes, then activities by period (weekday or weekend tables, her
 * likes, meals), out for a while now and then (residents), away unless visiting (friends: `visits`), asleep from her
 * bedtime. Contiguous, no gaps.
 */
export function planDay(girl: GirlId, day: number, seed: number, visits: readonly Visit[] = []): DaySlot[] {
  const d = GIRL_DAYS[girl];
  const weekend = isWeekend(day);
  const r = rand(seedOf('plan', girl, day, seed));
  const wake = Math.round(between(r, d.wake[0], d.wake[1]) / 5) * 5;
  const bed = Math.round(between(r, d.bed[0], d.bed[1]) / 5) * 5;
  const slots: DaySlot[] = [];
  if (!d.lives) {
    const v = visits.find((x) => x.girl === girl);
    if (!v) return [{ from: 0, to: DAY, activity: 'away', room: null }];
    slots.push({ from: 0, to: v.from, activity: 'away', room: null });
    fill(girl, v.from, v.to, weekend, r, slots);
    slots.push({ from: v.to, to: DAY, activity: 'away', room: null });
    return merge(slots.filter((s) => s.to > s.from));
  }
  slots.push({ from: 0, to: wake, activity: 'sleep', room: bedroomOf(girl) });
  let t = wake;
  for (const p of PERIODS) {
    const start = Math.max(t, TIME_OF_DAY_START[p]);
    const end = Math.min(bed, p === 'night' ? DAY : periodEnd(p));
    if (end <= start) continue;
    const outChance = weekend ? 0 : (d.out[p] ?? 0);
    if (r() < outChance && end - start >= 120) {
      // Out for part of the period (at work, at uni, at the gym), home for the rest.
      const len = Math.min(end - start, Math.round(between(r, ACTIVITY_MINUTES.away[0], ACTIVITY_MINUTES.away[1]) / 5) * 5);
      const at = start + Math.round((r() * (end - start - len)) / 5) * 5;
      fill(girl, start, at, weekend, r, slots);
      slots.push({ from: at, to: at + len, activity: 'away', room: null });
      fill(girl, at + len, end, weekend, r, slots);
    } else fill(girl, start, end, weekend, r, slots);
    t = end;
  }
  slots.push({ from: Math.max(t, bed), to: DAY, activity: 'sleep', room: bedroomOf(girl) });
  return merge(slots.filter((s) => s.to > s.from));
}

/** The slot at a minute of the day. */
export function slotAt(plan: readonly DaySlot[], minute: number): DaySlot {
  const m = ((minute % DAY) + DAY) % DAY;
  return plan.find((s) => m >= s.from && m < s.to) ?? plan.at(-1)!;
}

/** She is in the house (not away). Asleep counts as home. */
export const isHomeSlot = (s: DaySlot): boolean => s.activity !== 'away';

// ---- The day's end ----

/** The world state the day's end works on: every girl's tank and mood, his meter, the fridge. */
export interface DayState {
  time: number;
  meter: number;
  girls: Record<GirlId, GirlState>;
  fridge: FoodId[];
  fridgeDay: number;
  seed: number;
}

/** He wakes up at 08:00. */
export const WAKE_MINUTE = 8 * 60;
/** Overnight, moods move this share of the way back to her baseline. */
export const MOOD_SETTLE = 0.25;

/** When he wakes after sleeping at `time`: 08:00 the next day, or the same day when he goes to bed after midnight. */
export function wakeTime(time: number): number {
  const day0 = Math.floor(time / DAY) * DAY;
  return minuteOfDay(time) < WAKE_MINUTE - 60 ? day0 + WAKE_MINUTE : day0 + DAY + WAKE_MINUTE;
}

/**
 * Sleep ends the day: the clock jumps to the morning, every girl digests through the night (and gas comes back; never
 * the sister's, who never farts), her mood settles toward `baseline`, his meter is empty after a night's sleep, the
 * fridge holds the new day's stock.
 */
export function endDay(s: DayState, baseline: Partial<Record<GirlId, number>> = {}): DayState {
  const to = wakeTime(s.time);
  const girls = {} as Record<GirlId, GirlState>;
  for (const id of GIRL_IDS) {
    const g = id === SISTER ? s.girls[id] : digest(s.girls[id], s.time, to);
    const base = baseline[id];
    girls[id] = base === undefined ? g : { ...g, mood: Math.round(g.mood + (base - g.mood) * MOOD_SETTLE) };
  }
  const fday = stockDay(to);
  const fresh = s.fridgeDay !== fday;
  return { ...s, time: to, meter: 0, girls, fridge: fresh ? fridgeFor(fday, s.seed) : s.fridge, fridgeDay: fday };
}

/** The day number and weekday at a game time (handy for views). */
export function calendar(time: number): { day: number; weekday: number; weekend: boolean; period: TimeOfDay } {
  const day = dayOf(time);
  return { day, weekday: weekdayOf(day), weekend: isWeekend(day), period: periodOf(time) };
}

// ---- The phone's delivery app (chapter 2 on, §15.3: no money) ----

/** Minutes until an order lands in the fridge, and how many orders a day. */
export const DELIVERY_MINUTES = 45;
export const ORDERS_PER_DAY = 2;

/** The app's menu for a day: the pick of the day (featured) and three more. */
export function phoneMenu(day: number, seed: number): { pick: FoodId; more: FoodId[] } {
  const r = rand(seedOf('phone', day, seed));
  const all: FoodId[] = ['beans', 'eggs', 'broccoli', 'fizzy', 'cheese', 'garlic', 'shake', 'curry'];
  const pool = [...all];
  const take = (): FoodId => pool.splice(Math.floor(r() * pool.length), 1)[0]!;
  const pick = take();
  return { pick, more: [take(), take(), take()] };
}
