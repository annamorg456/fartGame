// Sleep and the day's end (docs/GAME_PLAN.md §4.1; LB list item 2): E on the bed after 20:00 fades the screen to dark
// ("Good night"), the night passes (digestion, gas regen, his meter emptied, the fridge restocked), and the
// next morning fades in with the day's card; the friends have gone home, the girls who live here start their morning.
// A banner marks each change of the time of day (the lights change behind it). The night is lane LA's `endDay`
// (core/day.ts: wake at 08:00, the night's digestion, his meter empty, the fridge, moods settling to their baselines).
import { create } from 'zustand';
import { clockText, dayText, minuteOfDay, timeOfDay } from '../core/clock.ts';
import type { TimeOfDay } from '../core/contracts.ts';
import { endDay } from '../core/day.ts';
import { moodBaselines } from '../core/director/people.ts';
import type { SaveState } from '../core/types.ts';
import { BED_SPOT } from '../data/house.ts';
import { resumeRoam } from './flow.ts';
import { roamWorld } from './roam.ts';
import { writeSlot } from './saveSlot.ts';
import { game } from './store.ts';

/** He can sleep from this minute of the day (20:00) until 06:00. */
export const SLEEP_FROM = 20 * 60;

export interface DayCard {
  title: string;
  sub?: string;
  /** A full-screen fade to dark (sleep) instead of a banner. */
  dark: boolean;
}

export const useDayEnd = create<{ card: DayCard | null; sleeping: boolean }>()(() => ({ card: null, sleeping: false }));

/** The night (lane LA's endDay over the save): the morning, the night's digestion, his meter, the fridge, the moods. Pure. */
export function nightEnd(save: SaveState): SaveState {
  const d = endDay({ time: save.time, meter: save.meter, girls: save.girls, fridge: save.fridge, fridgeDay: save.fridgeDay, seed: save.seed }, moodBaselines());
  return { ...save, time: d.time, meter: d.meter, girls: d.girls, fridge: d.fridge, fridgeDay: d.fridgeDay };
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
  const next = nightEnd(game.get().save!);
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
