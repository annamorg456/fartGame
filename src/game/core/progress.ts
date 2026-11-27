// The story's progress (docs/GAME_PLAN.md §9; GAME_LANES LA 5): the chapter, what has been done (counters), the flags
// (unlocks and story marks), the beats seen, the tutorial hints, the requests' bests and the smell clinic's training,
// the director's memory. Kept in its own save slot (world/progressSlot.ts), tied to the game save by its seed. Pure.
import type { ChapterId } from './contracts.ts';
import type { DirectorState } from './director/director.ts';

export const PROGRESS_VERSION = 1;

export interface Progress {
  version: 1;
  /** The game save it belongs to (a new game starts a new progress). */
  seed: number;
  chapter: ChapterId;
  /** What has happened: 'sniff', 'faint', 'fed', 'fed:<girl>', 'session', 'session:<position>', 'session:<situation>',
   * 'session_friend', 'req:<request>', 'req_won:<request>', 'visit:<girl>', 'pov', 'day', 'talk'. */
  counts: Record<string, number>;
  /** Counts at the start of the current chapter (goals count from there). */
  chapterStart: Record<string, number>;
  /** Unlocks ('sit:', 'pos:', 'req:', 'girl:', 'guy:', 'phone') and story marks. */
  flags: string[];
  beats: string[];
  /** Beats he said "not now" to, and the game time they may come back. */
  snooze: Record<string, number>;
  hints: { seen: string[] };
  /** Best scores per request (0–100). */
  best: Record<string, number>;
  /** The smell clinic's tolerance training: extra meter points before a faint (LC adds it to the tolerance). */
  training: number;
  director: DirectorState | null;
}

export function newProgress(seed: number): Progress {
  return { version: PROGRESS_VERSION, seed: seed >>> 0, chapter: 1, counts: {}, chapterStart: {}, flags: [], beats: [], snooze: {}, hints: { seen: [] }, best: {}, training: 0, director: null };
}

/** A stored progress for this game save, or null (none, broken, or another save's). */
export function parseProgress(raw: unknown, seed: number): Progress | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Partial<Progress>;
  if (p.version !== PROGRESS_VERSION || p.seed !== seed >>> 0) return null;
  const okChapter = p.chapter === 'free' || [1, 2, 3, 4, 5].includes(p.chapter as number);
  if (!okChapter || !p.counts || !Array.isArray(p.flags) || !Array.isArray(p.beats) || !p.hints || !p.best || typeof p.training !== 'number') return null;
  return { ...(p as Progress), chapterStart: p.chapterStart ?? {}, snooze: p.snooze ?? {}, director: p.director ?? null };
}

/** Adds to counters. */
export function bump(p: Progress, ...keys: string[]): Progress {
  if (!keys.length) return p;
  const counts = { ...p.counts };
  for (const k of keys) counts[k] = (counts[k] ?? 0) + 1;
  return { ...p, counts };
}

export const count = (p: Progress, key: string): number => p.counts[key] ?? 0;
/** A counter since the current chapter began. */
export const countInChapter = (p: Progress, key: string): number => count(p, key) - (p.chapterStart[key] ?? 0);

export function addFlags(p: Progress, flags: readonly string[]): Progress {
  const add = flags.filter((f) => !p.flags.includes(f));
  return add.length ? { ...p, flags: [...p.flags, ...add] } : p;
}

export const hasFlag = (p: Progress, f: string): boolean => p.flags.includes(f);

/** A request's best score (kept when beaten). */
export function noteBest(p: Progress, key: string, score: number): Progress {
  return score > (p.best[key] ?? -1) ? { ...p, best: { ...p.best, [key]: score } } : p;
}

/** The clinic's training adds points (capped: Iron nose is the real long game). */
export const MAX_TRAINING = 40;
export function train(p: Progress, points: number): Progress {
  return { ...p, training: Math.min(MAX_TRAINING, p.training + Math.max(0, points)) };
}
