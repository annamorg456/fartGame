// The story as a state machine (docs/GAME_PLAN.md §9; GAME_LANES LA 5): game events count up, goals are checked
// against the counts since the chapter began, the next beat is the first of the chapter whose needs are met (and not
// seen, not snoozed), a played beat sets its flags and can move the story on (the new chapter's unlocks with it).
// After chapter 5: free play, with every unlock. Pure.
import type { ChapterId, FartGirlId, GirlId, PositionId, RequestId, SituationId, WorldView } from '../contracts.ts';
import { minuteOfDay } from '../clock.ts';
import { addFlags, bump, countInChapter, type Progress } from '../progress.ts';
import { BEATS } from '../../data/story/index.ts';
import { chapterById } from '../../data/story/chapters.ts';
import type { Beat, Goal } from '../../data/story/types.ts';
import { CHAPTER_UNLOCKS, unlocksUpTo } from '../../data/story/unlocks.ts';

export type StoryEvent =
  | { kind: 'sniff' | 'pov' | 'day' | 'talk' }
  | { kind: 'fed'; girl: GirlId }
  | {
    kind: 'session'; outcome: 'fainted' | 'survived' | 'done'; situation: SituationId; position: PositionId; girls: readonly FartGirlId[];
    /** Other positions it played in before it ended in `position` (an escalation switched it). */
    also?: readonly PositionId[];
  }
  | { kind: 'request'; request: RequestId; won: boolean }
  | { kind: 'visit'; girl: GirlId };

const FRIENDS: readonly GirlId[] = ['kiki', 'elena', 'maya'];

/** Counts what happened. */
export function noteStory(p: Progress, ev: StoryEvent): Progress {
  switch (ev.kind) {
    case 'fed':
      return bump(p, 'fed', `fed:${ev.girl}`);
    case 'session': {
      const positions = [...new Set([ev.position, ...(ev.also ?? [])])];
      const keys = ['session', ...positions.map((p) => `session:${p}`), `session:${ev.situation}`, ...ev.girls.map((g) => `session_with:${g}`)];
      if (ev.girls.some((g) => FRIENDS.includes(g))) keys.push('session_friend');
      if (ev.outcome === 'fainted') keys.push('faint');
      return bump(p, ...keys);
    }
    case 'request':
      return bump(p, `req:${ev.request}`, ...(ev.won ? [`req_won:${ev.request}`] : []));
    case 'visit':
      return addFlags(bump(p, `visit:${ev.girl}`), [`met:${ev.girl}`]);
    default:
      return bump(p, ev.kind);
  }
}

export function goalDone(p: Progress, g: Goal): boolean {
  const c = g.check;
  if ('flag' in c) return p.flags.includes(c.flag);
  if ('each' in c) return c.each.every((k) => countInChapter(p, k) >= c.at);
  return countInChapter(p, c.count) >= c.at;
}

/** The current chapter's goals and whether each is done (free play: none). */
export function chapterGoals(p: Progress): Array<{ goal: Goal; done: boolean }> {
  if (p.chapter === 'free') return [];
  return (chapterById(p.chapter)?.goals ?? []).map((goal) => ({ goal, done: goalDone(p, goal) }));
}

const inHours = (minute: number, [from, to]: readonly [number, number]): boolean => {
  const h = minute / 60;
  return from <= to ? h >= from && h < to : h >= from || h < to;
};

/** Whether a beat's needs are met now. */
export function beatReady(p: Progress, b: Beat, view: WorldView | null): boolean {
  const n = b.needs;
  if (p.chapter !== b.chapter || p.beats.includes(b.id)) return false;
  if (view && (p.snooze[b.id] ?? -Infinity) > view.time) return false;
  if (n.after && !n.after.every((id) => p.beats.includes(id))) return false;
  if (n.flags && !n.flags.every((f) => p.flags.includes(f))) return false;
  if (n.notFlags?.some((f) => p.flags.includes(f))) return false;
  if (n.counts && !Object.entries(n.counts).every(([k, v]) => countInChapter(p, k) >= v)) return false;
  const goals = chapterGoals(p);
  if (n.goals && !n.goals.every((id) => goals.find((g) => g.goal.id === id)?.done)) return false;
  if (n.allGoals && !goals.every((g) => g.done)) return false;
  if (!view) return true;
  if (n.hours && !inHours(minuteOfDay(view.time), n.hours)) return false;
  if (n.home && !n.home.every((id) => view.girls.some((g) => g.id === id && g.home && g.activity !== 'sleep' && g.activity !== 'away'))) return false;
  return true;
}

/** The beat to play now, if any (the first ready one of the chapter, in story order). */
export function dueBeat(p: Progress, view: WorldView | null): Beat | null {
  return BEATS.find((b) => beatReady(p, b, view)) ?? null;
}

/** He said "not now": the beat comes back in three game hours. */
export const SNOOZE = 180;

/**
 * A beat has played: `accepted` false (he said "not now" to what it starts) snoozes it; otherwise it is seen, its
 * flags are set and, when it advances the story, the new chapter begins (its unlocks granted, counts restarted).
 */
export function beatPlayed(p: Progress, b: Beat, accepted: boolean, time: number): Progress {
  if (!accepted) return { ...p, snooze: { ...p.snooze, [b.id]: time + SNOOZE } };
  let next: Progress = { ...p, beats: [...p.beats, b.id] };
  if (b.flags) next = addFlags(next, b.flags);
  if (b.advance !== undefined) next = enterChapter(next, b.advance);
  return next;
}

/** Starts a chapter: its unlocks, the counts it measures from. Free play opens everything. */
export function enterChapter(p: Progress, chapter: ChapterId): Progress {
  const flags = chapter === 'free' ? [...unlocksUpTo('free'), 'free_play'] : chapter === 1 ? [] : CHAPTER_UNLOCKS[chapter];
  return { ...addFlags(p, flags), chapter, chapterStart: { ...p.counts } };
}

/** The chapter's title for the HUD ("Chapter 2 · Chiara's friends", "Free play"). */
export function chapterTitle(chapter: ChapterId): string {
  if (chapter === 'free') return 'Free play';
  return `Chapter ${chapter} · ${chapterById(chapter)?.title ?? ''}`;
}

