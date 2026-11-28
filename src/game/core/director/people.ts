// The girls' moods and signature farts (docs/GAME_PLAN.md §6, §9; GAME_LANES LA 2): what each thing he does is worth
// to her mood (data/girls.ts mood rules), and her signature kind leaning her farts. Pure.
import type { GirlId } from '../contracts.ts';
import type { Rand } from '../random.ts';
import type { FoodId } from '../types.ts';
import type { FartKind } from '../../data/foods.ts';
import { GIRLS, tasteOf } from '../../data/girls.ts';

export type MoodEvent =
  | { kind: 'fed'; food: FoodId }
  | { kind: 'sniffed' | 'faint' | 'survived' | 'ignored' | 'compliment' }
  | { kind: 'custom'; amount: number };

const clamp = (v: number): number => Math.min(100, Math.max(0, v));

/** Her mood change for an event (the sister ignores the fart events: she never takes part). */
export function moodDelta(id: GirlId, ev: MoodEvent): number {
  const m = GIRLS[id].mood;
  switch (ev.kind) {
    case 'fed': {
      const t = tasteOf(id, ev.food);
      return t === 'refuses' ? m.refused : t === 'favourite' ? m.fed + m.favourite : m.fed;
    }
    case 'custom':
      return ev.amount;
    default:
      return m[ev.kind];
  }
}

export const moodAfter = (id: GirlId, mood: number, ev: MoodEvent): number => clamp(mood + moodDelta(id, ev));

/** Which kinds each bar zone allows (as core/bar.ts kindFor). */
const ZONE_KINDS: Readonly<Record<string, readonly FartKind[]>> = {
  dud: ['silent'], weak: ['squeak', 'puff', 'silent'], normal: ['puff', 'sputter', 'wet', 'silent'], strong: ['long', 'sputter', 'wet'], deadly: ['deadly', 'long'],
};

/** Her signature leans a fart: when the zone allows her kind, it replaces the drawn one 35 % of the time. */
export function withSignature(id: GirlId, zone: string, kind: FartKind, r: Rand): FartKind {
  const sig = GIRLS[id].signature;
  if (!sig || sig === kind) return kind;
  return ZONE_KINDS[zone]?.includes(sig) && r() < 0.35 ? sig : kind;
}

/** Baselines per girl (endDay's overnight settle). */
export function moodBaselines(): Record<GirlId, number> {
  const out = {} as Record<GirlId, number>;
  for (const g of Object.values(GIRLS)) out[g.id] = g.mood.baseline;
  return out;
}
