// A request's farts (docs/GAME_PLAN.md §8; GAME_LANES LA 6): what SessionHooks.onFart reports, and an off-screen
// stand-in that draws the same kind of farts from the girls' gas, food and signature (core/bar's zones and kinds, her
// signature lean) for when no 3D session runs them (S1's stub host, the UI lab). Pure.
import type { FartGirlId, HitZoneId } from '../contracts.ts';
import { kindFor, zoneAt, zonesFor } from '../bar.ts';
import type { Rand } from '../random.ts';
import { stinkOf } from '../stink.ts';
import type { FoodId } from '../types.ts';
import { withSignature } from '../director/people.ts';
import { FOODS, type FartKind } from '../../data/foods.ts';

export interface RequestFart {
  girl: FartGirlId;
  zone: HitZoneId;
  kind: FartKind;
  stink: number;
  food: FoodId | null;
}

export interface FartSource {
  girl: FartGirlId;
  gas: number;
  flavour: FoodId | null;
}

const KINDS: readonly FartKind[] = ['puff', 'squeak', 'sputter', 'wet', 'silent', 'long', 'deadly'];
export const asKind = (k: string): FartKind => (KINDS.includes(k as FartKind) ? (k as FartKind) : 'puff');

/** One fart from a girl: a bar press at a random spot (her gas sets the zones), her food and signature lean it. */
export function drawFart(src: FartSource, r: Rand): RequestFart {
  const zone = zoneAt(r(), zonesFor(src.gas));
  const kind = withSignature(src.girl, zone, kindFor(zone, src.flavour, r), r);
  const food = src.flavour ? FOODS[src.flavour].stink : 1;
  return { girl: src.girl, zone, kind, stink: stinkOf(zone, 'faceSitSquat', food, 0), food: src.flavour };
}

/** `perGirl` farts from each girl, taking turns. */
export function drawRound(girls: readonly FartSource[], perGirl: number, r: Rand): RequestFart[] {
  const out: RequestFart[] = [];
  for (let i = 0; i < perGirl; i++) for (const g of girls) out.push(drawFart(g, r));
  return out;
}
