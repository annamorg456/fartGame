// The fart bar (docs/GAME_PLAN.md §7): a cursor sweeps left and right; where it stops is the hit. The zones are
// symmetric round the middle (dud | weak | normal | STRONG | DEADLY | STRONG | normal | weak | dud); her gas widens the
// middle; the cursor speeds up with every fart; after a STRONG or DEADLY hit a quick second bar (half-width zones, 1 s
// to react) adds a follow-up, and a third can follow (runs of 2 to 3). Pure.
import type { FartKind } from '../data/foods.ts';
import { FOODS } from '../data/foods.ts';
import type { Rand } from './random.ts';
import { HITS, type HitZone } from './stink.ts';
import type { FoodId } from './types.ts';

/** Half-widths round the middle (0–0.5 of the bar), each including the ones inside it. */
export interface BarZones {
  deadly: number;
  strong: number;
  normal: number;
  weak: number;
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** The zones for her gas (0–100); a run's quick bar halves them. */
export function zonesFor(gas: number, run = false): BarZones {
  const g = Math.min(1, Math.max(0, gas / 100));
  const k = run ? 0.5 : 1;
  return {
    deadly: lerp(0.008, 0.05, g) * k,
    strong: lerp(0.03, 0.13, g) * k,
    normal: lerp(0.1, 0.27, g) * k,
    weak: lerp(0.24, 0.4, g) * k,
  };
}

/** The zone under the cursor at `x` (0 left edge, 1 right edge). */
export function zoneAt(x: number, z: BarZones): HitZone {
  const d = Math.abs(x - 0.5);
  if (d <= z.deadly) return 'deadly';
  if (d <= z.strong) return 'strong';
  if (d <= z.normal) return 'normal';
  if (d <= z.weak) return 'weak';
  return 'dud';
}

/** The cursor at `t` seconds for a sweep (left to right) of `period` seconds: a triangle wave from 0 to 1 and back. */
export function cursorAt(t: number, period: number): number {
  const u = (t / period) % 2;
  return u <= 1 ? u : 2 - u;
}

/** One sweep's length: 1.25 s at first, 6 % faster with every fart of the session, never under 0.55 s. */
export function periodFor(fartsSoFar: number): number {
  return Math.max(0.55, 1.25 * Math.pow(0.94, fartsSoFar));
}

/** The quick bar's time to react (s). */
export const RUN_WINDOW = 1;
/** At most this many farts in a run. */
export const MAX_RUN = 3;

/** A hit that starts (or continues) a run. */
export const startsRun = (zone: HitZone): boolean => zone === 'strong' || zone === 'deadly';

/** The best hit her gas allows (a hit she cannot afford drops a zone); null when she has not even a dud left. */
export function affordable(zone: HitZone, gas: number): HitZone | null {
  const order: HitZone[] = ['deadly', 'strong', 'normal', 'weak', 'dud'];
  for (let i = order.indexOf(zone); i < order.length; i++) {
    const z = order[i]!;
    if (HITS[z].gas <= gas + 1e-9) return z;
  }
  return null;
}

/** She is out of gas: not even a dud left. */
export const outOfGas = (gas: number): boolean => affordable('dud', gas) === null;

/** The fart a hit becomes (the cloud, the sound's length): leaning to her food's kinds where the hit allows. */
export function kindFor(zone: HitZone, flavour: FoodId | null, r: Rand): FartKind {
  const leans = flavour ? FOODS[flavour].leans : [];
  const options: Record<HitZone, readonly FartKind[]> = {
    dud: ['silent'],
    weak: ['squeak', 'puff'],
    normal: ['puff', 'sputter', 'wet', 'silent'],
    strong: ['long', 'sputter', 'wet'],
    deadly: ['deadly', 'long'],
  };
  const list = options[zone];
  const leaned = list.filter((k) => leans.includes(k));
  if (leaned.length && r() < 0.6) return leaned[Math.floor(r() * leaned.length)]!;
  // A plain pick, the zone's main kind most often.
  return r() < 0.55 ? list[0]! : list[Math.floor(r() * list.length)]!;
}
