// Random farts in free roam (docs/GAME_PLAN.md §4.1): while she has gas she farts now and then during an activity;
// more gas, more often. A passing fart is small (a little gas, a weak stink) and can be sniffed. Pure.
import { FOODS } from '../data/foods.ts';
import type { Rand } from './random.ts';
import { meterGain, stinkOf } from './stink.ts';
import type { GirlState, ToleranceId } from './types.ts';

/** Below this much gas she does not fart in free roam. */
export const ROAM_FART_MIN_GAS = 14;
/** Gas a passing fart uses (about a STRONG hit's: free roam's farts never empty a tank a session needs). */
export const ROAM_FART_GAS = 3;
/** At least this many game minutes between two of her farts in free roam. */
export const ROAM_FART_GAP = 9;

/** The chance she farts in one game minute (0 with too little gas; about one every 30 minutes on a full tank). */
export function fartChancePerMinute(gas: number): number {
  if (gas < ROAM_FART_MIN_GAS) return 0;
  return ((gas - 10) / 90) * (1 / 30);
}

/** Whether she farts in the next `minutes` of game time (draws once per call; `sinceLast` in game minutes). */
export function rollFart(gas: number, minutes: number, sinceLast: number, r: Rand): boolean {
  if (sinceLast < ROAM_FART_GAP || minutes <= 0) return false;
  const p = 1 - Math.pow(1 - fartChancePerMinute(gas), minutes);
  return r() < p;
}

/** Her tank after a passing fart. */
export function afterRoamFart(girl: GirlState): GirlState {
  return { ...girl, gas: Math.max(0, girl.gas - ROAM_FART_GAS) };
}

/** What sniffing a passing fart does to his meter (a normal hit at the passing strength, her food's stink). */
export function sniffGain(girl: GirlState, tolerance: ToleranceId): number {
  const food = girl.flavour ? FOODS[girl.flavour].stink : 1;
  return meterGain(stinkOf('normal', 'passing', food, 0), tolerance);
}

/** Her mood after he sniffed (she likes that he did). */
export const SNIFF_MOOD = 6;

/** After a sniff she asks "want more?" when she has the gas for a session (50: a face-sit finishes him at Average) and the mood. */
export const WANT_MORE_GAS = 50;
export function wantsMore(girl: GirlState): boolean {
  return girl.gas >= WANT_MORE_GAS && girl.mood >= 55;
}
