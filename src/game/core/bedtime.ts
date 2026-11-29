// Bedtime in free roam (docs/GAME_PLAN.md §5 "Bedtime": the bed face-sit or the dutch oven; docs/work/W4-bedroom.md):
// E at the bed at night ("Go to bed", 20:00 to 02:00) or on a lazy morning ("Stay in bed", 06:00 to 10:00), and her
// offer in the dialog box: at night her face-sit on the bed or under the duvet with her (the dutch oven), in the
// morning the duvet; with too little gas she says so. The lean runtime's small trigger until the director runs there
// (its card `sit_bedtime` asks the same between 22:00 and 02:00). Pure.
import type { PositionId } from './contracts.ts';
import { minuteOfDay } from './clock.ts';
import type { GirlState } from './types.ts';

export type BedMoment = 'night' | 'morning';

/** The hours (from, to; to may wrap past midnight) of each moment. */
export const BED_HOURS: Readonly<Record<BedMoment, readonly [number, number]>> = { night: [20, 2], morning: [6, 10] };

/** Her gas and mood for a bed session (the director's bedtime card asks the same). */
export const BED_GAS = 50;
export const BED_MOOD = 45;

/** The bed in the house (the "Bed" piece at (−0.37, 0, 2.95), yaw 90, its head end west): x0, z0, x1, z1. */
export const BED_RECT: readonly [number, number, number, number] = [-1.47, 2.1, 0.66, 3.8];
/** How close to the bed's edge E works (m). */
export const BED_REACH = 0.8;

export function bedMoment(time: number): BedMoment | null {
  const h = minuteOfDay(time) / 60;
  for (const m of ['night', 'morning'] as const) {
    const [from, to] = BED_HOURS[m];
    if (from < to ? h >= from && h < to : h >= from || h < to) return m;
  }
  return null;
}

/** He is within reach of the bed (his feet; the bed is not walkable). */
export function nearBed(x: number, z: number, reach = BED_REACH): boolean {
  const [x0, z0, x1, z1] = BED_RECT;
  const dx = Math.max(x0 - x, 0, x - x1);
  const dz = Math.max(z0 - z, 0, z - z1);
  return Math.hypot(dx, dz) <= reach;
}

/** The prompt at the bed, or null (not near it, or not the hour). */
export function bedPrompt(x: number, z: number, time: number): { moment: BedMoment; label: string } | null {
  const moment = bedMoment(time);
  if (!moment || !nearBed(x, z)) return null;
  return { moment, label: moment === 'night' ? 'Go to bed' : 'Stay in bed a little longer' };
}

export const bedReady = (girl: Pick<GirlState, 'gas' | 'mood'>): boolean => girl.gas >= BED_GAS && girl.mood >= BED_MOOD;

export interface BedOffer {
  /** Her line's pool (data/lines) and its fallback. */
  line: string;
  fallback: string;
  choices: ReadonlyArray<{ id: PositionId | 'no'; label: string }>;
}

/** Her offer at the bed: the positions of the moment when she is ready, else her "not tonight". */
export function bedOffer(moment: BedMoment, ready: boolean): BedOffer {
  if (!ready) {
    return {
      line: 'bed_empty', fallback: moment === 'night' ? 'Not tonight. I\'m empty. Feed me tomorrow and we\'ll see.' : 'Too early. I\'ve got nothing in me yet.',
      choices: [{ id: 'no', label: moment === 'night' ? 'Good night.' : 'Fair enough.' }],
    };
  }
  if (moment === 'night') {
    return {
      line: 'ask_bedtime', fallback: 'Bed? Already? Mind if I join... on your face?',
      choices: [{ id: 'bed_facesit', label: 'Sit on my face.' }, { id: 'dutch_oven', label: 'Under the duvet with you.' }, { id: 'no', label: 'Just sleep.' }],
    };
  }
  return {
    line: 'ask_lazy_morning', fallback: 'Five more minutes? Get back under the duvet with me.',
    choices: [{ id: 'dutch_oven', label: 'Under the duvet.' }, { id: 'no', label: 'Time to get up.' }],
  };
}
