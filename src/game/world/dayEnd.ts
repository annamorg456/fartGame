// Sleep and the day's end (docs/GAME_PLAN.md §4.1; LB list item 2): E on the bed after 20:00 fades the screen to dark
// ("Good night"), the night passes (digestion, gas regen, his meter's drain, the fridge restocked at 07:00), and the
// next morning fades in with the day's card; the friends have gone home, the girls who live here start their morning.
// A banner marks each change of the time of day (the lights change behind it). Lane LB's local day end: lane LA's
// `endDay` (core/day.ts) replaces `localEndDay` at the merge.
import { create } from 'zustand';
import { clockText, DAY, dayText, minuteOfDay, timeOfDay } from '../core/clock.ts';
import type { TimeOfDay } from '../core/contracts.ts';
import { advance } from '../core/gas.ts';
import type { SaveState } from '../core/types.ts';
import { BED_SPOT } from '../data/house.ts';
import { resumeRoam } from './flow.ts';
import { roamWorld } from './roam.ts';
import { writeSlot } from './saveSlot.ts';
import { game } from './store.ts';

/** He can sleep from this minute of the day (20:00) until 06:00. */
export const SLEEP_FROM = 20 * 60;
/** The morning he wakes up (07:00). */
export const WAKE_AT = 7 * 60;

export interface DayCard {
  title: string;
  sub?: string;
  /** A full-screen fade to dark (sleep) instead of a banner. */
  dark: boolean;
}

export const useDayEnd = create<{ card: DayCard | null; sleeping: boolean }>()(() => ({ card: null, sleeping: false }));

/** Minutes from `time` to the next 07:00. */
export function minutesToMorning(time: number): number {
  const m = minuteOfDay(time);
  return m < WAKE_AT ? WAKE_AT - m : DAY - m + WAKE_AT;
}

/** The local day end: the night passes (digestion, regen, his meter's drain, the morning restock). Pure. */
export function localEndDay(save: SaveState): SaveState {
  return advance(save, minutesToMorning(save.time));
}

export const canSleep = (time: number): boolean => {
  const m = minuteOfDay(time);
  return m >= SLEEP_FROM || m < 6 * 60;
};

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** E on the bed. */
export async function sleep(): Promise<void> {
  const save = game.get().save;
  const w = roamWorld();
  if (!save || !w || useDayEnd.getState().sleeping) return;
  if (!canSleep(save.time)) {
    game.toast(`Not tired yet. (Sleep from ${clockText(SLEEP_FROM)}.)`);
    return;
  }
  useDayEnd.setState({ sleeping: true, card: { title: 'Good night.', dark: true } });
  game.set({ prompt: null });
  await wait(1400);
  const next = localEndDay(game.get().save!);
  game.set({ save: next });
  // Friends go home overnight; the girls who live here wake up into their morning.
  for (const g of w.household.girls.values()) {
    if (g.present && g.id !== 'sophie' && g.id !== 'chiara') {
      g.hold();
      g.mode = 'away';
      g.activity = 'away';
    }
  }
  w.household.settleAll(next.time);
  await resumeRoam({ x: BED_SPOT.at[0], z: BED_SPOT.at[2] - 0.35, yaw: 180 });
  void writeSlot(next);
  useDayEnd.setState({ card: { title: dayText(next.time), sub: 'Good morning.', dark: true } });
  await wait(1600);
  useDayEnd.setState({ card: null, sleeping: false });
}

let lastPeriod: TimeOfDay | null = null;
let bannerUntil = 0;

/** One frame of free roam: a banner when the time of day changes. */
export function periodFrame(time: number): void {
  const period = timeOfDay(time);
  const now = performance.now();
  if (lastPeriod !== null && period !== lastPeriod && !useDayEnd.getState().sleeping) {
    const names: Record<TimeOfDay, string> = { morning: 'Morning', day: 'Day', evening: 'Evening', night: 'Night' };
    useDayEnd.setState({ card: { title: names[period], sub: clockText(time), dark: false } });
    bannerUntil = now + 2600;
  }
  lastPeriod = period;
  const card = useDayEnd.getState().card;
  if (card && !card.dark && now > bannerUntil) useDayEnd.setState({ card: null });
}
