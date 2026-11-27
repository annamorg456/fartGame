// Sophie's day (docs/GAME_PLAN.md §4.1): a schedule of activities that changes with the time of day. Each pick is
// weighted by the hour, never the same activity twice running, with a length drawn from the activity's range (game
// minutes). Pure; the staging (where, which clip) is in data/activities.ts.
import { hourOf } from './clock.ts';
import { between, type Rand, weighted } from './random.ts';

export type ActivityId = 'cook' | 'tv' | 'phone' | 'fridge';
export const ACTIVITY_IDS: readonly ActivityId[] = ['cook', 'tv', 'phone', 'fridge'];

interface Rule {
  minutes: readonly [number, number];
  weight: (hour: number) => number;
}

const meal = (h: number): boolean => (h >= 7 && h < 9.5) || (h >= 12 && h < 14) || (h >= 18 && h < 20.5);

export const ACTIVITY_RULES: Readonly<Record<ActivityId, Rule>> = {
  cook: { minutes: [25, 45], weight: (h) => (meal(h) ? 6 : 0.6) },
  tv: { minutes: [30, 60], weight: (h) => (h >= 19 || h < 1 ? 5 : h >= 14 ? 2 : 0.8) },
  phone: { minutes: [20, 40], weight: () => 1.6 },
  fridge: { minutes: [6, 12], weight: (h) => (meal(h) ? 1.6 : 1) },
};

export interface Planned {
  id: ActivityId;
  minutes: number;
}

/** The next activity at game time `time` after `prev`. */
export function nextActivity(time: number, prev: ActivityId | null, r: Rand): Planned {
  const h = hourOf(time);
  const rows = ACTIVITY_IDS.map((id) => [id, id === prev ? 0 : ACTIVITY_RULES[id].weight(h)] as const);
  const id = weighted(rows, r) ?? 'phone';
  const [lo, hi] = ACTIVITY_RULES[id].minutes;
  return { id, minutes: Math.round(between(r, lo, hi)) };
}
