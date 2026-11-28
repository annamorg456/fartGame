// The story's data shapes (docs/GAME_PLAN.md §9; GAME_LANES LA 5): chapters with goals, and beats (talk scenes with
// when they can play, what they start and what they change).
import type { CastId, ChapterId, GirlId, RequestId, RoomId, SessionRequest } from '../../core/contracts.ts';

/** A goal is a counter reached since the chapter began, a flag, or several counters each reached. */
export type GoalCheck = { count: string; at: number } | { flag: string } | { each: readonly string[]; at: number };

export interface Goal {
  id: string;
  label: string;
  check: GoalCheck;
}

export interface Chapter {
  id: Exclude<ChapterId, 'free'>;
  title: string;
  blurb: string;
  goals: readonly Goal[];
}

export interface BeatNeeds {
  /** Goals of the beat's chapter done. */
  goals?: readonly string[];
  /** Every goal of the chapter done. */
  allGoals?: boolean;
  counts?: Readonly<Record<string, number>>;
  flags?: readonly string[];
  notFlags?: readonly string[];
  /** Hours of the day [from, to) (wrapping past midnight). */
  hours?: readonly [number, number];
  /** These girls at home and awake. */
  home?: readonly GirlId[];
  /** Beats already seen. */
  after?: readonly string[];
}

export interface BeatThen {
  /** Friends who arrive first (the front door). */
  visit?: readonly GirlId[];
  session?: SessionRequest;
  request?: RequestId;
  /** "yes" needed from the last line's choices for the session or request (otherwise the beat waits a few hours). */
  ask?: boolean;
}

export interface Beat {
  id: string;
  chapter: Exclude<ChapterId, 'free'>;
  needs: BeatNeeds;
  room: RoomId;
  lines: ReadonlyArray<{ who: CastId; text: string }>;
  choices?: ReadonlyArray<{ id: string; label: string }>;
  then?: BeatThen;
  /** Flags it sets when it plays (unlocks, story marks). */
  flags?: readonly string[];
  /** It moves the story to this chapter when it is done. */
  advance?: ChapterId;
}
