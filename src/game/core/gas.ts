// Food, gas and time (docs/GAME_PLAN.md §6, §4.1): the fridge restocks every morning with 4 to 6 random foods; food
// she eats fills her tank after its digestion delay and flavours the gas; gas also comes back slowly by itself; his
// meter drains between sessions. Pure functions over the save.
import { FOOD_IDS, FOODS, type Taste } from '../data/foods.ts';
import { DAY, dayOf, minuteOfDay } from './clock.ts';
import { GIRL_IDS, type GirlId } from './contracts.ts';
import { rand, seedOf } from './random.ts';
import type { FoodId, GirlState, SaveState } from './types.ts';

/** Gas that comes back by itself (per game hour), and his meter's drain between sessions (per game hour). */
export const GAS_REGEN_PER_HOUR = 2;
export const METER_DRAIN_PER_HOUR = 6;
/** The fridge restocks at 07:00. */
export const RESTOCK_MINUTE = 7 * 60;

const clamp = (v: number, lo = 0, hi = 100): number => Math.min(hi, Math.max(lo, v));

/** The day whose stock the fridge should hold at `time` (before 07:00 it is still yesterday's). */
export function stockDay(time: number): number {
  return minuteOfDay(time) >= RESTOCK_MINUTE ? dayOf(time) : dayOf(time) - 1;
}

/** That day's fridge: 4 to 6 different foods, drawn from the day and the save's seed. */
export function fridgeFor(day: number, seed: number): FoodId[] {
  const r = rand(seedOf('fridge', day, seed));
  const count = 4 + Math.floor(r() * 3);
  const pool = [...FOOD_IDS];
  const out: FoodId[] = [];
  while (out.length < count && pool.length) out.push(pool.splice(Math.floor(r() * pool.length), 1)[0]!);
  return out;
}

/** Digestion and regen for a girl from `from` to `to` (game minutes). */
export function digest(girl: GirlState, from: number, to: number): GirlState {
  if (to <= from) return girl;
  let gas = girl.gas + (GAS_REGEN_PER_HOUR * (to - from)) / 60;
  let flavour = girl.flavour;
  const digesting = [];
  for (const d of girl.digesting) {
    if (d.readyAt <= to) {
      gas += d.gas;
      flavour = d.food;
    } else digesting.push(d);
  }
  if (gas === girl.gas && digesting.length === girl.digesting.length) return girl;
  return { ...girl, gas: clamp(gas), digesting, flavour };
}

/** Every girl digested from `from` to `to` (the same object when nothing changed). */
export function digestAll(girls: Record<GirlId, GirlState>, from: number, to: number): Record<GirlId, GirlState> {
  let out: Record<GirlId, GirlState> | null = null;
  for (const id of GIRL_IDS) {
    const g = girls[id];
    // The sister never farts: her tank stays empty (food only lifts her mood).
    const next = id === 'chiara' ? g : digest(g, from, to);
    if (next !== g) (out ??= { ...girls })[id] = next;
  }
  return out ?? girls;
}

/** Moves the save's clock forward `minutes`: digestion, regen, his meter's drain, the morning restock. */
export function advance(save: SaveState, minutes: number): SaveState {
  if (minutes <= 0) return save;
  const to = save.time + minutes;
  const next: SaveState = {
    ...save,
    time: to,
    girls: digestAll(save.girls, save.time, to),
    meter: clamp(save.meter - (METER_DRAIN_PER_HOUR * minutes) / 60),
  };
  return restock(next);
}

/** Restocks during the day (docs/GAME_FEEDBACK.md 5): one or two a day between these hours, up to this many foods. */
export const DAY_RESTOCK_HOURS = [10, 20] as const;
export const FRIDGE_MAX = 6;

/** The minutes of `day` someone fills the fridge again (one or two, at least two hours apart; the same for the same day). */
export function dayRestocks(day: number, seed: number): number[] {
  const r = rand(seedOf('restock', day, seed));
  const [from, to] = [DAY_RESTOCK_HOURS[0] * 60, DAY_RESTOCK_HOURS[1] * 60];
  const first = Math.round(from + r() * (to - from));
  if (r() < 0.5) return [first];
  const second = first - from >= to - first ? from + Math.round(r() * (first - from - 120)) : first + 120 + Math.round(r() * (to - first - 120));
  return [first, second].sort((a, b) => a - b);
}

/** The fridge filled up again when a restock of the day falls in (`from`, now]: foods it does not hold yet, to FRIDGE_MAX at most. */
export function dayRestock(save: SaveState, from: number): { save: SaveState; restocked: boolean } {
  const day = dayOf(save.time);
  const due = dayRestocks(day, save.seed).some((m) => {
    const at = (day - 1) * DAY + m;
    return at > from && at <= save.time;
  });
  if (!due || save.fridge.length >= FRIDGE_MAX) return { save, restocked: false };
  const r = rand(seedOf('restocked', Math.floor(save.time), save.seed));
  const pool = FOOD_IDS.filter((f) => !save.fridge.includes(f));
  const want = Math.min(FRIDGE_MAX, Math.max(4 + Math.floor(r() * 3), save.fridge.length + 2));
  const fridge = [...save.fridge];
  while (fridge.length < want && pool.length) fridge.push(pool.splice(Math.floor(r() * pool.length), 1)[0]!);
  return fridge.length > save.fridge.length ? { save: { ...save, fridge }, restocked: true } : { save, restocked: false };
}

/** One girl's state changed (a new save object). */
export function withGirl(save: SaveState, id: GirlId, patch: (g: GirlState) => GirlState): SaveState {
  return { ...save, girls: { ...save.girls, [id]: patch(save.girls[id]) } };
}

/** Restocks the fridge when the save is past this day's 07:00 and the fridge is older. */
export function restock(save: SaveState): SaveState {
  const day = stockDay(save.time);
  if (save.fridgeDay === day) return save;
  return { ...save, fridge: fridgeFor(day, save.seed), fridgeDay: day };
}

/** How many of her last meals are remembered. */
const EATEN_KEPT = 16;

export type FeedResult = { ok: true; save: SaveState; favourite: boolean } | { ok: false; save: SaveState; reason: 'refused' | 'missing' };

/**
 * `girl` (Sophie by default) eats `food` from the fridge at the save's time: it leaves the fridge and digests (its gas
 * arrives after the food's delay); a favourite lifts her mood more. The food she refuses stays in the fridge (a small
 * mood dip). The sister eats too, but her food only lifts her mood (she never farts: no gas, no flavour).
 */
export function feed(save: SaveState, food: FoodId, taste: Taste, girl: GirlId = 'sophie'): FeedResult {
  const i = save.fridge.indexOf(food);
  if (i < 0) return { ok: false, save, reason: 'missing' };
  const her = save.girls[girl];
  if (taste.refuses === food) {
    return { ok: false, save: withGirl(save, girl, (g) => ({ ...g, mood: clamp(g.mood - 3) })), reason: 'refused' };
  }
  const f = FOODS[food];
  const favourite = taste.favourites.includes(food);
  const fridge = [...save.fridge];
  fridge.splice(i, 1);
  const next: GirlState = {
    ...her,
    mood: clamp(her.mood + (favourite ? 10 : 4)),
    digesting: girl === 'chiara' ? her.digesting : [...her.digesting, { food, readyAt: save.time + f.readyMinutes, gas: f.gas }],
    eaten: [...(her.eaten ?? []), { food, at: save.time }].slice(-EATEN_KEPT),
  };
  return { ok: true, save: { ...withGirl(save, girl, () => next), fridge, stats: { ...save.stats, fed: save.stats.fed + 1 } }, favourite };
}

/** Gas still on its way (for the HUD's "digesting" mark) and when the next lot arrives. */
export function pending(girl: GirlState): { gas: number; nextAt: number | null } {
  const gas = girl.digesting.reduce((s, d) => s + d.gas, 0);
  const nextAt = girl.digesting.reduce<number | null>((m, d) => (m === null || d.readyAt < m ? d.readyAt : m), null);
  return { gas, nextAt };
}

export { DAY };
