// Sleep and the day's end on the lean runtime (E2A; the studio's world/dayEnd.ts; docs/GAME_PLAN.md §4.1): at the bed
// at night, when no session follows, the screen fades to dark ("Good night"), the night passes (lane LA's endDay: the
// night's digestion and gas regen, his meter emptied, the fridge restocked, moods settling to their baselines), the
// friends have gone home, the household wakes into its morning, and the morning fades in with the day's card (the HUD
// shows it: world/dayEndUi.ts). No React.
import { dayText, minuteOfDay } from '../core/clock.ts';
import { endDay } from '../core/day.ts';
import { moodBaselines } from '../core/director/people.ts';
import type { SaveState } from '../core/types.ts';
import { BED_SPOT } from '../data/house.ts';
import { useDayEnd } from '../world/dayEndUi.ts';
import { writeSlot } from '../world/saveSlot.ts';
import { game } from '../world/store.ts';
import { roamNow } from './flow.ts';

/** He can sleep from 20:00 until 06:00. */
export const SLEEP_FROM = 20 * 60;

export const canSleep = (time: number): boolean => {
  const m = minuteOfDay(time);
  return m >= SLEEP_FROM || m < 6 * 60;
};

/** The night over the save (lane LA's endDay): the morning, digestion, his meter, the fridge, the moods. Pure. */
export function nightEnd(save: SaveState): SaveState {
  const d = endDay({ time: save.time, meter: save.meter, girls: save.girls, fridge: save.fridge, fridgeDay: save.fridgeDay, seed: save.seed }, moodBaselines());
  return { ...save, time: d.time, meter: d.meter, girls: d.girls, fridge: d.fridge, fridgeDay: d.fridgeDay };
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** He sleeps (the bed at night): the dark, the night, the morning. */
export async function sleepNight(): Promise<void> {
  const save = game.get().save;
  const roam = roamNow();
  if (!save || !roam || useDayEnd.getState().sleeping || !canSleep(save.time)) return;
  useDayEnd.setState({ sleeping: true, card: { title: 'Good night.', dark: true } });
  game.set({ prompt: null, dialog: null });
  await wait(1400);
  const next = nightEnd(game.get().save ?? save);
  game.set({ save: next });
  // Friends go home overnight; the sister and Sophie wake into their morning.
  roam.girls.household.sendFriendsHome();
  await roam.girls.household.settleAll(next.time).catch(() => undefined);
  roam.sophie.place('cook', next.time);
  roam.resume({ x: BED_SPOT.at[0], z: BED_SPOT.at[2] - 0.35, yaw: 180 });
  void writeSlot(next);
  useDayEnd.setState({ card: { title: dayText(next.time), sub: 'Good morning.', dark: true } });
  await wait(1600);
  useDayEnd.setState({ card: null, sleeping: false });
}
