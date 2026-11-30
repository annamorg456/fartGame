// Calling Sophie to the bedroom, or lying down for a nap there until she comes (the user, 2026-11-30: "when i go to the
// bedroom, i should be able to call sophie, for a session there, maybe either call, or just put myself asleep and sophie
// comes"): at any hour. The bed's own hours (core/bedtime.ts: "Go to bed", "Stay in bed") keep their prompt beside it;
// anywhere else in the room, and beside the bed the rest of the day, these. Pure.
import { bedMoment, nearBed } from './bedtime.ts';
import type { PositionId, SessionRequest } from './contracts.ts';
import { advance, dayRestock, feed, pending, withGirl } from './gas.ts';
import type { GirlState, SaveState } from './types.ts';
import { FOODS } from '../data/foods.ts';
import { GIRLS } from '../data/girls.ts';

/** Gas and mood for her to come when he calls (less than the bed's own offer: he asked). */
export const CALL_GAS = 20;
export const CALL_MOOD = 25;
/** A nap: she comes once she has this much gas; he sleeps at least and at most this long (game minutes). */
export const NAP_GAS = 60;
export const NAP_MIN = 30;
export const NAP_MAX = 300;

/** Snacks she takes from the fridge while he naps, at most. */
const NAP_SNACKS = 2;

/**
 * The nap over the save: the time passes until Sophie has NAP_GAS (NAP_MIN to NAP_MAX minutes); with too little in her
 * she helps herself from the fridge first (what she likes to eat and what is ready soonest), so she comes unless it is
 * empty.
 */
export function napOver(start: SaveState): { save: SaveState; minutes: number; snacks: number } {
  let save = start;
  let minutes = 0;
  let snacks = 0;
  while (minutes < NAP_MIN || (minutes < NAP_MAX && save.girls.sophie.gas < NAP_GAS)) {
    if (snacks < NAP_SNACKS && save.girls.sophie.gas + pending(save.girls.sophie).gas < NAP_GAS) {
      const taste = GIRLS.sophie.taste;
      const food = [...save.fridge].filter((f) => f !== taste.refuses && FOODS[f].readyMinutes <= NAP_MAX - minutes).sort((a, b) => FOODS[b].gas - FOODS[a].gas)[0];
      const ate = food ? feed(save, food, taste, 'sophie') : null;
      // Her own snack: not one of his feeds. (Nothing to eat: she looks again later, the fridge is restocked in the day.)
      if (ate?.ok) {
        const eaten = save.girls.sophie.eaten;
        save = withGirl({ ...ate.save, stats: save.stats }, 'sophie', (g) => ({ ...g, eaten }));
        snacks++;
      }
    }
    save = dayRestock(advance(save, 10), save.time).save;
    minutes += 10;
  }
  return { save, minutes, snacks };
}

export type CallPlace = 'call' | 'lie';

/** What E does where he is in the bedroom: lie down (beside the bed, outside the bed's own hours) or call her. */
export function bedroomPrompt(inBedroom: boolean, x: number, z: number, time: number): { place: CallPlace; label: string } | null {
  if (!inBedroom) return null;
  if (nearBed(x, z)) return bedMoment(time) ? null : { place: 'lie', label: 'Lie down' };
  return { place: 'call', label: 'Call Sophie' };
}

export const canCome = (girl: Pick<GirlState, 'gas' | 'mood'>): boolean => girl.gas >= CALL_GAS && girl.mood >= CALL_MOOD;

/** The sessions she can be asked for in the bedroom, and their requests. */
export const BEDROOM_SESSIONS: ReadonlyArray<{ id: string; label: string; request: SessionRequest }> = [
  { id: 'bed_facesit', label: 'Sit on my face.', request: { situation: 'bedtime', position: 'bed_facesit', girls: ['sophie'] } },
  { id: 'real_sit', label: 'Full weight.', request: { situation: 'bedtime', position: 'real_sit', girls: ['sophie'] } },
  { id: 'dutch_oven', label: 'Under the duvet.', request: { situation: 'bedtime', position: 'dutch_oven', girls: ['sophie'] } },
  { id: 'all_fours', label: 'On all fours, in the closet.', request: { situation: 'hide_seek', position: 'all_fours', girls: ['sophie'], room: 'bedroom' } },
  { id: 'fart_box', label: 'The fart box.', request: { situation: 'want_more', position: 'fart_box', girls: ['sophie'], room: 'bedroom' } },
];

/** How she wakes him from a nap: one of these, not the last one again. */
const NAP_POSITIONS: ReadonlyArray<Extract<PositionId, 'bed_facesit' | 'real_sit'>> = ['bed_facesit', 'real_sit'];

export function napPosition(last: PositionId | null, r: () => number): Extract<PositionId, 'bed_facesit' | 'real_sit'> {
  const list = NAP_POSITIONS.filter((p) => p !== last);
  // Her face-sit more often than the full weight the first time.
  if (!last) return r() < 0.7 ? 'bed_facesit' : 'real_sit';
  return list[Math.floor(r() * list.length)] ?? 'bed_facesit';
}
