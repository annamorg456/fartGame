// The guys' rules (docs/GAME_PLAN.md §8, §9 chapters 3 to 5; GAME_LANES LA 7): the tolerance duel (two guys side by
// side on the floor, the same farts at the same time: who passes out first loses) and the judge at the contest (his
// own star ratings, harsh or lenient, caring more for the sound or the smell, and his winner). The guys never fart.
// Pure.
import type { FartGirlId, GuyId } from './contracts.ts';
import type { Rand } from './random.ts';
import { FAINT_AT, sessionGain } from './stink.ts';
import type { ToleranceId } from './types.ts';
import { GUYS } from '../data/guys.ts';
import { starsFor, stinkiest } from './requests/contest.ts';
import type { RequestFart } from './requests/farts.ts';

// ---- The tolerance duel ----

export interface DuelState {
  him: number;
  rival: number;
  farts: number;
  /** null while it lasts. */
  result: 'won' | 'lost' | 'draw' | null;
}

export const duelStart = (him = 0, rival = 0): DuelState => ({ him, rival, farts: 0, result: null });

/** Points of meter a guy takes from a stink in the duel (a session's share): his tolerance, and (him only) the clinic's training. */
export function guyGain(stink: number, tolerance: ToleranceId, training = 0): number {
  return sessionGain(stink, tolerance) * (100 / (100 + training));
}

/**
 * One fart each (the two girls fart at once): `stinkHim` on him, `stinkRival` on the rival. Whoever reaches 100 first
 * loses; both on the same fart is a draw.
 */
export function duelFart(s: DuelState, stinkHim: number, stinkRival: number, his: { tolerance: ToleranceId; training: number }, rival: GuyId): DuelState {
  if (s.result) return s;
  const him = Math.min(FAINT_AT, s.him + guyGain(stinkHim, his.tolerance, his.training));
  const r = Math.min(FAINT_AT, s.rival + guyGain(stinkRival, GUYS[rival].tolerance));
  const hisOut = him >= FAINT_AT - 1e-6;
  const rivalOut = r >= FAINT_AT - 1e-6;
  const result = hisOut && rivalOut ? 'draw' : hisOut ? 'lost' : rivalOut ? 'won' : null;
  return { him, rival: r, farts: s.farts + 1, result };
}

/** What the rival says as his meter climbs (deadpan, he never farts back). */
export function rivalLine(rival: GuyId, meter: number, r: Rand): string {
  const name = GUYS[rival].name;
  const low = [`${name}: "Is that it?"`, `${name}: "I've smelled worse. At the gym."`, `${name}: "Easy."`];
  const mid = [`${name}: "Okay. Okay. That one was real."`, `${name}: "My eyes are just... sweating."`, `${name}: "Breathing through my mouth is allowed, right?"`];
  const high = [`${name}: "I can see colours."`, `${name}: "Tell my mum I was brave."`, `${name}: "Not... yet..."`];
  const list = meter >= 75 ? high : meter >= 40 ? mid : low;
  return list[Math.floor(r() * list.length)]!;
}

// ---- The judge ----

/** The judge's stars for a fart: the truth bent by his harshness, his taste for the sound, a little noise; 1–5. */
export function judgeStars(judge: GuyId, f: RequestFart, r: Rand): number {
  const j = GUYS[judge].judge;
  const loud = f.kind === 'deadly' || f.kind === 'long' || f.kind === 'sputter' ? 1 : f.kind === 'silent' ? -1 : 0;
  const raw = starsFor(f.stink) - j.harsh * 0.8 + loud * j.sound * 0.8 + (r() - 0.5) * 0.8;
  return Math.max(1, Math.min(5, Math.round(raw)));
}

export interface JudgeVerdict {
  /** The judge's total per girl, and his winner. */
  totals: Partial<Record<FartGirlId, number>>;
  winner: FartGirlId | null;
  /** The true stinkiest (the smell alone). */
  truth: FartGirlId | null;
}

export function judgeVerdict(judge: GuyId, farts: readonly RequestFart[], r: Rand): JudgeVerdict {
  const totals: Partial<Record<FartGirlId, number>> = {};
  for (const f of farts) totals[f.girl] = (totals[f.girl] ?? 0) + judgeStars(judge, f, r);
  let winner: FartGirlId | null = null;
  for (const [g, v] of Object.entries(totals) as [FartGirlId, number][]) if (winner === null || v > (totals[winner] ?? 0)) winner = g;
  return { totals, winner, truth: stinkiest(farts) };
}

/** How close his ratings were to the judge's (0–100): the contest's "you and the judge agree" score. */
export function agreement(his: readonly number[], judge: readonly number[]): number {
  const n = Math.min(his.length, judge.length);
  if (!n) return 0;
  let s = 0;
  for (let i = 0; i < n; i++) s += Math.max(0, 1 - Math.abs(his[i]! - judge[i]!) / 4);
  return Math.round((s / n) * 100);
}
