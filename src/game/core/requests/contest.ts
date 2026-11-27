// Contest training (docs/GAME_PLAN.md §8): rate, don't faint. Each fart has a hidden truth (stars from its stink, the
// word its kind fits); he rates the sound (1 to 5 stars and a word) and, at the end, gives a verdict per girl (who was
// the stinkiest). Ratings close to the truth earn more. The contest itself (chapter 4) scores the same way, with the
// judge's own rating next to his (core/duel.ts). Pure.
import type { FartGirlId } from '../contracts.ts';
import type { Rand } from '../random.ts';
import { KIND_WORD, type RatingWord } from '../../data/requests/texts.ts';
import type { RequestFart } from './farts.ts';

export interface Truth {
  stars: number;
  word: RatingWord;
}

export interface Rating {
  stars: number;
  word: RatingWord;
}

/** Stink to stars: a dud ≈ 1, a deadly with strong food ≈ 5 (the face-sit's numbers). */
export function starsFor(stink: number): number {
  const cuts = [6, 14, 24, 34];
  return 1 + cuts.filter((c) => stink >= c).length;
}

export const truthOf = (f: RequestFart): Truth => ({ stars: starsFor(f.stink), word: KIND_WORD[f.kind].word });

const REACTIONS: readonly (readonly string[])[] = [
  ['He shrugs. Was that it?', 'He sniffs twice. Barely there.'],
  ['He sniffs. Mild. Not bad at all.', 'A little wrinkle of the nose.'],
  ['His eyes water a little. He nods slowly.', 'He sniffs, then coughs once.'],
  ['He gags. Then gags again.', 'He waves a hand in front of his face, eyes closed.'],
  ['His soul leaves his body for a moment.', 'He drums the floor with his fist.'],
];

/**
 * How he takes it (his meter and his face measure the smell, §8): the truth's stars, one off now and then (a nose is
 * not a meter), as a line.
 */
export function reactionFor(f: RequestFart, r: Rand): string {
  const t = starsFor(f.stink);
  const x = r();
  const shown = Math.max(1, Math.min(5, t + (x < 0.15 ? -1 : x > 0.85 ? 1 : 0)));
  const list = REACTIONS[shown - 1]!;
  return list[Math.floor(r() * list.length)]!;
}

/** One rating's score, 0–100: stars (70: exact, 45: one off, 15: two off) and the word (30, or 15 for a near one). */
export function scoreRating(f: RequestFart, r: Rating): number {
  const t = truthOf(f);
  const off = Math.abs(t.stars - r.stars);
  const stars = off === 0 ? 70 : off === 1 ? 45 : off === 2 ? 15 : 0;
  const word = r.word === t.word ? 30 : KIND_WORD[f.kind].near.includes(r.word) ? 15 : 0;
  return stars + word;
}

/** The girl whose farts stank the most in total (the true winner). */
export function stinkiest(farts: readonly RequestFart[]): FartGirlId | null {
  const totals = new Map<FartGirlId, number>();
  for (const f of farts) totals.set(f.girl, (totals.get(f.girl) ?? 0) + f.stink);
  let best: FartGirlId | null = null;
  for (const [g, v] of totals) if (best === null || v > totals.get(best)!) best = g;
  return best;
}

export interface ContestResult {
  /** Average rating score 0–100. */
  ratingScore: number;
  /** He named the true winner. */
  verdictRight: boolean;
  /** The final score 0–100 (ratings, plus 15 for the right verdict, capped). */
  score: number;
  winner: FartGirlId | null;
  /** Mood change for every girl in it. */
  mood: number;
  /** Trained well enough to count as a win (60 or more). */
  won: boolean;
}

export function contestResult(farts: readonly RequestFart[], ratings: readonly Rating[], verdict: FartGirlId | null): ContestResult {
  const scores = farts.map((f, i) => (ratings[i] ? scoreRating(f, ratings[i]!) : 0));
  const ratingScore = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;
  const winner = stinkiest(farts);
  const verdictRight = verdict !== null && verdict === winner;
  const score = Math.min(100, Math.round(ratingScore + (verdictRight ? 15 : 0)));
  return { ratingScore, verdictRight, score, winner, mood: score >= 60 ? 8 : 3, won: score >= 60 };
}
