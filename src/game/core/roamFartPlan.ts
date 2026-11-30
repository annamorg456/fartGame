// How a girl farts in free roam (the user, 2026-11-30: "at random, before farting, she speaks, like my tummy hurts or
// sorry i need to let one go, and then, she usually farts with always the same way: stands up and farts, should be more
// random, for example: she lifts a leg while seated, and only if i go sniff then she stands up"): what she says first (or
// nothing) and how long before, and one of the ways she has where she is, never the same one twice running. Pure.
import type { Rand } from './random.ts';

/** `still`: where she stands, as she is; `stand`: she gets up from her seat first; the rest are baked gestures (game-pack). */
export type FartWay = 'still' | 'stand' | 'lift' | 'sneaky' | 'strain' | 'hips' | 'tiptoe';

const SEATED: Readonly<Partial<Record<FartWay, number>>> = { lift: 4, sneaky: 2, strain: 1.6, stand: 2 };
const STANDING: Readonly<Partial<Record<FartWay, number>>> = { hips: 3, lift: 2.4, strain: 1.6, tiptoe: 1.4, still: 1.2 };

/** What she says before it: nothing, a short "sorry", or her tummy first (a longer wait, sometimes a second line). */
export type FartWarning = 'none' | 'sorry' | 'tummy';

export interface FartPlan {
  way: FartWay;
  warning: FartWarning;
  /** Seconds from her first line (or from now) to the fart. */
  wait: number;
  /** A second line `second` seconds before the fart (after the tummy). */
  second: number | null;
}

const between = (r: Rand, a: number, b: number): number => a + r() * (b - a);

/** One of the ways she has here (`has`: the baked ones), weighted, not the last one. */
export function pickWay(seated: boolean, has: (way: FartWay) => boolean, last: FartWay | null, r: Rand): FartWay {
  const base = seated ? SEATED : STANDING;
  const rows = (Object.entries(base) as Array<[FartWay, number]>).filter(([w]) => w === 'still' || w === 'stand' || has(w));
  const fresh = rows.filter(([w]) => w !== last);
  const list = fresh.length ? fresh : rows;
  let x = r() * list.reduce((s, [, w]) => s + w, 0);
  for (const [w, k] of list) {
    x -= k;
    if (x <= 0) return w;
  }
  return list[list.length - 1]?.[0] ?? (seated ? 'stand' : 'still');
}

/** Her next fart's plan. A sneaky one is never announced. */
export function planFart(seated: boolean, has: (way: FartWay) => boolean, last: FartWay | null, r: Rand): FartPlan {
  const way = pickWay(seated, has, last, r);
  const u = r();
  const warning: FartWarning = way === 'sneaky' || u < 0.28 ? 'none' : u < 0.7 ? 'sorry' : 'tummy';
  if (warning === 'none') return { way, warning, wait: 0, second: null };
  if (warning === 'sorry') return { way, warning, wait: between(r, 1.6, 2.6), second: null };
  const wait = between(r, 4.5, 7.5);
  return { way, warning, wait, second: r() < 0.6 ? between(r, 1.5, 2.0) : null };
}
