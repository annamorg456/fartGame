// What a deck card sees (docs/GAME_PLAN.md §9.1): the WorldView plus handy derived facts (the hour, the period, who
// is awake at home, the chapter as a number, the flags as a set) and the line memory. Pure.
import type { ChapterId, FartGirlId, GirlView, WorldView } from '../contracts.ts';
import { isFartGirl } from '../contracts.ts';
import { minuteOfDay } from '../clock.ts';
import type { LineMemory } from './lines.ts';

export interface CardCtx {
  view: WorldView;
  /** The save's seed (planned visits). */
  seed: number;
  minute: number;
  hour: number;
  /** 1–5, and 6 for free play. */
  chapter: number;
  flags: ReadonlySet<string>;
  /** Girls at home and awake (not asleep, not away). */
  awake: GirlView[];
  /** The fart girls among them. */
  fartAwake: (GirlView & { id: FartGirlId })[];
  memory: LineMemory;
  /** His name (for lines). */
  him: string;
}

export const chapterNum = (c: ChapterId): number => (c === 'free' ? 6 : c);

export const isAwake = (g: GirlView): boolean => g.home && g.activity !== 'sleep' && g.activity !== 'away';

export function cardCtx(view: WorldView, seed: number, memory: LineMemory, him = 'you'): CardCtx {
  const minute = minuteOfDay(view.time);
  const awake = view.girls.filter(isAwake);
  return {
    view, seed, minute, hour: minute / 60, chapter: chapterNum(view.chapter), flags: new Set(view.flags), awake,
    fartAwake: awake.filter((g): g is GirlView & { id: FartGirlId } => isFartGirl(g.id)), memory, him,
  };
}

/** The girl with the most gas among `list` (ties: the first), or null. */
export function gassiest<T extends GirlView>(list: readonly T[]): T | null {
  return list.reduce<T | null>((best, g) => (!best || g.gas > best.gas ? g : best), null);
}

/** A fart girl who can carry a session: awake, with `gas` and `mood` at least. */
export function ready(c: CardCtx, gas: number, mood: number): (GirlView & { id: FartGirlId })[] {
  return c.fartAwake.filter((g) => g.gas >= gas && g.mood >= mood);
}

/** Inside [from, to) hours of the day (wrapping past midnight when from > to). */
export function between(c: CardCtx, from: number, to: number): boolean {
  return from <= to ? c.hour >= from && c.hour < to : c.hour >= from || c.hour < to;
}
