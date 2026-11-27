// The game clock (docs/GAME_PLAN.md §4.1): game minutes since day 1, 00:00. One real second is one game minute in
// free roam (a day lasts 24 minutes of play); sessions and cut scenes do not move it. Pure.

export const MINUTES_PER_SECOND = 1;
export const DAY = 24 * 60;

export type TimeOfDay = 'morning' | 'day' | 'evening' | 'night';

export const dayOf = (time: number): number => Math.floor(time / DAY) + 1;
export const minuteOfDay = (time: number): number => ((time % DAY) + DAY) % DAY;
export const hourOf = (time: number): number => minuteOfDay(time) / 60;

export function timeOfDay(time: number): TimeOfDay {
  const h = hourOf(time);
  if (h >= 6 && h < 11) return 'morning';
  if (h >= 11 && h < 17) return 'day';
  if (h >= 17 && h < 22) return 'evening';
  return 'night';
}

/** "08:05". */
export function clockText(time: number): string {
  const m = Math.floor(minuteOfDay(time));
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/** "Day 3 · Wed". */
export function dayText(time: number): string {
  const d = dayOf(time);
  return `Day ${d} · ${WEEKDAYS[(d - 1) % 7]}`;
}
