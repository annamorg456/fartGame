// A headless run of the director over many days (docs/GAME_PLAN.md §9.1 "a headless simulation plays many days and
// checks the variety"; GAME_LANES LA 3): a simple world (the girls' plans, gas and digestion, the visits the director
// starts, a player who feeds the girls three times a day and takes what is offered) and the director drawing each
// hour. Records, per hour, what could happen and what did. Pure.
import { DAY, dayOf, minuteOfDay } from '../clock.ts';
import { type ChapterId, type GameEvent, GIRL_IDS, type GirlId, type GirlView, isFartGirl, type WorldView } from '../contracts.ts';
import { type DaySlot, periodOf, planDay, slotAt, type Visit, weekdayOf } from '../day.ts';
import { digest, fridgeFor } from '../gas.ts';
import { rand, seedOf } from '../random.ts';
import type { GirlState } from '../types.ts';
import { CARDS, unlocked } from '../director/cards.ts';
import { cardCtx } from '../director/context.ts';
import { directorHour, type DirectorState, newDirector } from '../director/director.ts';
import { moodAfter } from '../director/people.ts';
import { FOODS } from '../../data/foods.ts';
import { GIRLS, tasteOf } from '../../data/girls.ts';
import { unlocksUpTo } from '../../data/story/unlocks.ts';

export interface SimHour {
  time: number;
  day: number;
  /** Cards that fit the world this hour (chapter, flags, conditions; pacing aside). */
  fitting: number;
  events: GameEvent[];
}

export interface SimOptions {
  days: number;
  seed: number;
  chapter: ChapterId;
  /** Flags on top of the chapter's unlocks. */
  flags?: readonly string[];
}

interface World {
  time: number;
  meter: number;
  girls: Record<GirlId, GirlState>;
  visits: Record<number, Visit[]>;
  home: Set<GirlId>;
}

const FEED_HOURS = [9, 13, 19];

function viewOf(w: World, o: SimOptions, flags: readonly string[], plans: Map<string, DaySlot[]>): WorldView {
  const day = dayOf(w.time);
  const minute = minuteOfDay(w.time);
  const visits = w.visits[day] ?? [];
  const girls: GirlView[] = GIRL_IDS.map((id) => {
    const key = `${id}|${day}|${visits.filter((v) => v.girl === id).map((v) => `${v.from}-${v.to}`).join(',')}`;
    let plan = plans.get(key);
    if (!plan) {
      plan = planDay(id, day, o.seed, visits);
      plans.set(key, plan);
    }
    const slot = slotAt(plan, minute);
    const lives = id === 'sophie' || id === 'chiara';
    const home = lives ? slot.activity !== 'away' : w.home.has(id);
    const activity = home ? (slot.activity === 'away' ? 'tv' : slot.activity) : 'away';
    const g = w.girls[id];
    return { id, home, activity, room: home ? (slot.room ?? 'living') : null, gas: g.gas, mood: g.mood, flavour: g.flavour };
  });
  return {
    time: w.time, day, weekday: weekdayOf(day), timeOfDay: periodOf(w.time), chapter: o.chapter, girls,
    him: { room: 'living', meter: w.meter, asleep: false }, flags,
  };
}

function apply(w: World, ev: GameEvent, view: WorldView): void {
  const g = (id: GirlId): GirlState => w.girls[id];
  const set = (id: GirlId, s: Partial<GirlState>): void => {
    w.girls[id] = { ...g(id), ...s };
  };
  switch (ev.kind) {
    case 'roam_fart':
      set(ev.girl, { gas: Math.max(0, g(ev.girl).gas - 6), mood: moodAfter(ev.girl, g(ev.girl).mood, { kind: 'sniffed' }) });
      w.meter = Math.min(99, w.meter + 4);
      break;
    case 'situation':
      for (const id of ev.request.girls) set(id, { gas: Math.max(0, g(id).gas - 40), mood: moodAfter(id, g(id).mood, { kind: 'faint' }) });
      w.meter = 20;
      break;
    case 'request':
      set(ev.girl, { gas: Math.max(0, g(ev.girl).gas - 16), mood: moodAfter(ev.girl, g(ev.girl).mood, { kind: 'custom', amount: 6 }) });
      break;
    case 'visit': {
      const day = dayOf(w.time);
      if (ev.arrive) {
        w.home.add(ev.girl);
        const from = minuteOfDay(w.time);
        (w.visits[day] ??= []).push({ girl: ev.girl, from, to: Math.min(DAY - 15, from + 180) });
      } else w.home.delete(ev.girl);
      break;
    }
    case 'rare':
      if (ev.rare === 'fridge_raid') {
        for (const v of view.girls) {
          if (v.home && isFartGirl(v.id)) set(v.id, { digesting: [...g(v.id).digesting, { food: 'beans', readyAt: w.time + 60, gas: 20 }] });
        }
      } else {
        for (const v of view.girls) if (v.home && isFartGirl(v.id) && v.gas >= 30) set(v.id, { gas: v.gas - 30 });
      }
      break;
    default:
      break;
  }
}

/** The player feeds the hungriest fart girl awake at home something she eats from the day's fridge. */
function feed(w: World, view: WorldView, seed: number): void {
  const fridge = fridgeFor(dayOf(w.time), seed);
  const home = view.girls.filter((v) => v.home && v.activity !== 'sleep' && isFartGirl(v.id)).sort((a, b) => a.gas - b.gas);
  const girl = home[0];
  if (!girl) return;
  const food = fridge.find((f) => tasteOf(girl.id, f) === 'favourite') ?? fridge.find((f) => tasteOf(girl.id, f) !== 'refuses');
  if (!food) return;
  const s = w.girls[girl.id];
  w.girls[girl.id] = {
    ...s, mood: moodAfter(girl.id, s.mood, { kind: 'fed', food }),
    digesting: [...s.digesting, { food, readyAt: w.time + FOODS[food].readyMinutes, gas: FOODS[food].gas }],
  };
}

/** Plays `days` days hour by hour from day 1, 00:00. */
export function simulateDays(o: SimOptions): SimHour[] {
  const flags = [...unlocksUpTo(o.chapter), ...(o.flags ?? [])];
  const girls = {} as Record<GirlId, GirlState>;
  for (const id of GIRL_IDS) girls[id] = { gas: 30, mood: GIRLS[id].mood.baseline, digesting: [], flavour: null };
  const w: World = { time: 0, meter: 0, visits: {}, home: new Set(), girls };
  let director: DirectorState = newDirector();
  const plans = new Map<string, DaySlot[]>();
  const out: SimHour[] = [];
  for (let h = 0; h < o.days * 24; h++) {
    const view = viewOf(w, o, flags, plans);
    const c = cardCtx(view, o.seed, {});
    const fitting = CARDS.filter((card) => (card.minChapter ?? 1) <= c.chapter && unlocked(c, card.flag) && card.fit(c) > 0).length;
    const step = directorHour(view, director, { seed: o.seed, r: rand(seedOf('sim', h, o.seed)) });
    director = step.state;
    for (const ev of step.events) apply(w, ev, view);
    if (FEED_HOURS.includes(h % 24)) feed(w, view, o.seed);
    out.push({ time: w.time, day: dayOf(w.time), fitting, events: step.events });
    const to = w.time + 60;
    for (const id of GIRL_IDS) w.girls[id] = digest(w.girls[id], w.time, to);
    w.meter = Math.max(0, w.meter - 6);
    w.time = to;
  }
  return out;
}

/** Distinct cards drawn in [fromDay, toDay]. */
export function distinctCards(hours: readonly SimHour[], fromDay: number, toDay: number): Set<string> {
  return new Set(hours.filter((h) => h.day >= fromDay && h.day <= toDay).flatMap((h) => h.events.map((e) => e.card)));
}

/** The most times one card came in a single day, and which. */
export function maxPerDay(hours: readonly SimHour[]): { card: string; day: number; count: number } {
  const counts = new Map<string, number>();
  let best = { card: '', day: 0, count: 0 };
  for (const h of hours) {
    for (const e of h.events) {
      const k = `${h.day}|${e.card}`;
      const n = (counts.get(k) ?? 0) + 1;
      counts.set(k, n);
      if (n > best.count) best = { card: e.card, day: h.day, count: n };
    }
  }
  return best;
}
