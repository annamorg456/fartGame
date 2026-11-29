// The household's pure rules (docs/GAME_PLAN.md §4.1, §9), shared by both runtimes (world/household.ts on the studio,
// engine/household.ts on the lean one): what this house can stage for a girl, the sister's nights, the friends' local
// visit plan when the director does not drive them, and the lean free roam's limits (no fridge visits). No React.
import { type ActivityId, type GirlId, SISTER } from '../core/contracts.ts';
import type { DaySlot } from '../core/day.ts';
import { rand, seedOf } from '../core/random.ts';

/** A friend's visit today: [arrive, leave] in minutes of the day. */
export interface Visit {
  girl: GirlId;
  arrive: number;
  leave: number;
}

export const FRIENDS: readonly GirlId[] = ['kiki', 'elena', 'maya'];

/** What this house can stage for her (the sister is never in their bed: no sleep, no bed phone there). */
export function stageable(girl: GirlId, a: ActivityId): boolean {
  if (a === 'away') return false;
  return !(girl === SISTER && (a === 'sleep' || a === 'bed_phone'));
}

/**
 * What the lean free roam stages for her: `stageable`, but never the fridge (its door is part of the baked kitchen: she
 * clipped into it closed; the coordinator took fridge visits out).
 */
export const leanStageable = (girl: GirlId, a: ActivityId): boolean => a !== 'fridge' && stageable(girl, a);

/** The sister is out (her plan says away) or in her own room for the night (her plan's sleep). */
export const sisterOutIn = (slot: DaySlot): boolean => slot.activity === 'away' || slot.activity === 'sleep';

/**
 * The friends who come over on `day` (seeded): on weekdays one or two in the afternoon or the evening, at the weekend
 * up to three from late morning; a visit lasts 2 to 5 hours and ends by 23:30. Pure.
 */
export function visitsFor(day: number, seed: number): Visit[] {
  const r = rand(seedOf('visits', day, seed));
  const weekend = (day - 1) % 7 >= 5;
  const out: Visit[] = [];
  for (const girl of FRIENDS) {
    if (r() > (weekend ? 0.7 : 0.45)) continue;
    const arrive = Math.round((weekend ? 11 : 15) * 60 + r() * (weekend ? 8 : 5) * 60);
    const leave = Math.min(23.5 * 60, arrive + Math.round(120 + r() * 180));
    if (leave - arrive >= 60) out.push({ girl, arrive, leave });
  }
  return out;
}

/** Whether a friend's visit is on at a minute of the day. */
export const visitOn = (visits: readonly Visit[], girl: GirlId, minute: number): boolean => visits.some((v) => v.girl === girl && minute >= v.arrive && minute < v.leave);
