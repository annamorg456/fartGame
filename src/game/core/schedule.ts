// A girl's day (docs/GAME_PLAN.md §4.1, §9.1): her next activity, weighted by the hour, the weekend and what she likes
// (her personality), never the same activity twice running, with a length drawn from the activity's range (game
// minutes). Night is for sleeping (the girls who live here) and the friends' bed activities wait for the evening.
// Lane LB's local stand-in: lane LA's schedule tables (data/schedules.ts) replace these weights at the merge. Pure; the
// staging (where, which clip) is in data/activities.ts.
import { dayOf, hourOf } from './clock.ts';
import type { ActivityId, GirlId } from './contracts.ts';
import { between, type Rand, weighted } from './random.ts';

export type { ActivityId };

/** The activities a girl can be given in the house (not 'away', which is being out). */
export const ACTIVITY_IDS: readonly ActivityId[] = [
  'cook', 'tv', 'phone', 'fridge', 'eat', 'wash_up', 'game_desk', 'read', 'stretch', 'laundry', 'call', 'mirror', 'window', 'bed_phone', 'sleep',
];

interface Rule {
  minutes: readonly [number, number];
  weight: (hour: number, weekend: boolean) => number;
}

const meal = (h: number): boolean => (h >= 7 && h < 9.5) || (h >= 12 && h < 14) || (h >= 18 && h < 20.5);
const afterMeal = (h: number): boolean => (h >= 9 && h < 10.5) || (h >= 13.5 && h < 15) || (h >= 20 && h < 21.5);
const night = (h: number): boolean => h >= 23 || h < 6.5;

export const ACTIVITY_RULES: Readonly<Record<ActivityId, Rule>> = {
  cook: { minutes: [25, 45], weight: (h) => (meal(h) ? 6 : 0.4) },
  eat: { minutes: [15, 30], weight: (h) => (meal(h) ? 4 : 0.3) },
  wash_up: { minutes: [10, 20], weight: (h) => (afterMeal(h) ? 3 : 0.2) },
  fridge: { minutes: [5, 10], weight: (h) => (meal(h) ? 1.4 : 0.8) },
  tv: { minutes: [30, 60], weight: (h, we) => (h >= 19 || h < 1 ? 5 : h >= 14 ? 2 : we ? 1.5 : 0.7) },
  phone: { minutes: [20, 40], weight: () => 1.5 },
  game_desk: { minutes: [30, 60], weight: (h, we) => (h >= 15 ? 2.2 : we ? 1.6 : 0.6) },
  read: { minutes: [25, 50], weight: (h) => (h >= 10 && h < 18 ? 1.4 : 0.9) },
  stretch: { minutes: [15, 25], weight: (h) => (h >= 7 && h < 11 ? 2.5 : 0.6) },
  laundry: { minutes: [15, 25], weight: (h, we) => (h >= 10 && h < 18 ? (we ? 1.4 : 0.8) : 0.1) },
  call: { minutes: [10, 20], weight: () => 0.9 },
  mirror: { minutes: [8, 15], weight: (h) => (h >= 7 && h < 10 ? 2 : h >= 18 && h < 21 ? 1.2 : 0.4) },
  window: { minutes: [6, 12], weight: () => 0.7 },
  bed_phone: { minutes: [25, 45], weight: (h) => (h >= 21 || h < 1 ? 2.5 : h >= 13 && h < 16 ? 0.8 : 0.2) },
  sleep: { minutes: [120, 240], weight: () => 0 },
  away: { minutes: [60, 180], weight: () => 0 },
};

/** What each girl likes (multipliers over the rules): her personality in what she does. 0: never. */
export const GIRL_LIKES: Readonly<Record<GirlId, Partial<Record<ActivityId, number>>>> = {
  // The girlfriend (teaser): cooks, watches TV, lounges in their bed.
  sophie: { cook: 2, tv: 1.3, wash_up: 1.2, laundry: 1.2, bed_phone: 1.3 },
  // The sister (story only): on her phone and on calls, never in their bed.
  chiara: { phone: 2, call: 2.2, read: 1.3, cook: 0.6, wash_up: 0.6, stretch: 0.5, bed_phone: 0, laundry: 0.5 },
  // The chaotic one: games, raids the fridge.
  kiki: { game_desk: 2.2, fridge: 2, tv: 1.2, read: 0.4, laundry: 0, wash_up: 0.3, bed_phone: 0.5 },
  // The competitive one: works out, games to win.
  elena: { stretch: 2.6, game_desk: 1.6, mirror: 1.3, laundry: 0, bed_phone: 0.4 },
  // The shy one: reads, looks out of the window.
  maya: { read: 2.6, window: 1.8, phone: 1.2, game_desk: 0.6, laundry: 0, bed_phone: 0.4 },
};

/** The girls who live in the house (they sleep here); the others are friends who drop by. */
export const RESIDENTS: readonly GirlId[] = ['sophie', 'chiara'];

export interface Planned {
  id: ActivityId;
  minutes: number;
}

/** The weekend: day 6 and 7 of every week (day 1 is a Monday). */
export const isWeekend = (time: number): boolean => (dayOf(time) - 1) % 7 >= 5;

/** The next activity for `girl` (Sophie by default) at game time `time` after `prev`. */
export function nextActivity(time: number, prev: ActivityId | null, r: Rand, girl: GirlId = 'sophie'): Planned {
  const h = hourOf(time);
  if (night(h) && RESIDENTS.includes(girl) && girl !== 'chiara') {
    const [lo, hi] = ACTIVITY_RULES.sleep.minutes;
    return { id: 'sleep', minutes: Math.round(between(r, lo, hi)) };
  }
  const weekend = isWeekend(time);
  const likes = GIRL_LIKES[girl];
  const rows = ACTIVITY_IDS.map((id) => [id, id === prev ? 0 : ACTIVITY_RULES[id].weight(h, weekend) * (likes[id] ?? 1)] as const);
  const id = weighted(rows, r) ?? 'phone';
  const [lo, hi] = ACTIVITY_RULES[id].minutes;
  return { id, minutes: Math.round(between(r, lo, hi)) };
}
