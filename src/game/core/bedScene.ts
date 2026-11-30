// Bedtime's scenes (the user, 2026-11-30: "make a cutscene where sophie and you need to go to bed, with a dialouge, asking
// to either stay up or go to bed"): when she asks (once a night from 22:30, or E at the bed), which of the two nights it is
// (they alternate: the charger under the blankets, then "your pillow is this one"), and what she says. Pure.
import { FOODS } from '../data/foods.ts';
import { dayOf, minuteOfDay } from './clock.ts';
import type { FoodId, GirlState, SaveState } from './types.ts';

export type BedNight = 'charger' | 'pillow';

/** She asks by herself from 22:30 until 01:00, once a night. */
export const ASK_FROM = 22 * 60 + 30;
export const ASK_UNTIL = 60;
/** The least gas for a night with her (less: she only sleeps). */
export const NIGHT_GAS = 20;

/** The night a time belongs to (it runs past midnight). */
export const nightOf = (time: number): number => dayOf(time - 12 * 60);

export function asksNow(time: number, askedNight: number | null): boolean {
  const m = minuteOfDay(time);
  return (m >= ASK_FROM || m < ASK_UNTIL) && nightOf(time) !== askedNight;
}

/** Which scene tonight: one night the charger, the next her pillow. */
export const bedNight = (save: Pick<SaveState, 'time' | 'seed'>): BedNight => ((nightOf(save.time) + save.seed) % 2 === 0 ? 'charger' : 'pillow');

/** What he gave her today that made the most gas (since 05:00 of the night's day), or null. */
export function gassiest(girl: Pick<GirlState, 'eaten'>, time: number): FoodId | null {
  const from = (nightOf(time) - 1) * 24 * 60 + 5 * 60;
  let best: FoodId | null = null;
  for (const e of girl.eaten ?? []) if (e.at >= from && e.at <= time && (!best || FOODS[e.food].gas >= FOODS[best].gas)) best = e.food;
  return best;
}

/** A food inside a sentence. */
const IN_A_SENTENCE: Readonly<Record<FoodId, string>> = {
  beans: 'those beans', eggs: 'those eggs', broccoli: 'that broccoli', fizzy: 'that fizzy drink', cheese: 'that cheese', garlic: 'that garlic bread',
  shake: 'that protein shake', curry: 'that curry',
};

export const sorryLine = (food: FoodId | null): string => (food ? `Sorry. It was all ${IN_A_SENTENCE[food]} you gave me.` : 'Sorry. I\'ve been holding that one in all day.');

export const rewardLine = (fed: boolean): string => (fed ? 'C\'mon. You spoiled me today, now it\'s time for your reward.' : 'C\'mon. You\'ve been good today, now it\'s time for your reward.');

export const LINES = {
  ask: 'I can barely keep my eyes open. Are you coming to bed, or staying up?',
  up: 'Fine. Don\'t stay up too late.',
  empty: 'Not tonight. I\'m empty. Feed me tomorrow and we\'ll see.',
  charger: 'I think I lost my charger under the blankets. Can you go search for it?',
  lazy: 'Lazy. Good night, then.',
  down: 'Further down... a bit more.',
  warm: 'You\'re getting warm. It has to be right around there.',
  out: 'Well, I\'ll let you out when you find my charger.',
  night: 'Well, I guess you\'ll stay here all night, then.',
  pillow: 'Nuh-uh. Your pillow is this one.',
  ate: 'Also... I ate a lot today. Hope you don\'t mind.',
} as const;

export const ASK_CHOICES = [{ id: 'bed', label: 'Go to bed.' }, { id: 'up', label: 'Stay up.' }] as const;
export const CHARGER_CHOICES = [{ id: 'look', label: 'Sure, I\'ll look for it.' }, { id: 'no', label: 'Look for it yourself. Good night.' }] as const;
export const STINK_CHOICES = [{ id: 'ew', label: 'Ew, it stinks so bad!' }, { id: 'jesus', label: 'Jesus, Sophie, it smells!' }] as const;
export const NO_CHARGER = [{ id: 'none', label: 'There is no charger here.' }] as const;
