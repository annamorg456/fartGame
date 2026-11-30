// Nothing overlaps (the user, 2026-11-30: "i talk with kiki, she says to take beans from the fridge, and as i go, they ask
// for sleepover and do a session, it's overlapping"): the one rule everything that starts by itself asks before it starts
// (the director and the story: world/director.ts; hide and seek, her seated offers, bedtime: engine/).
//   held     something is on: a scene, a session (loading too), a dialog, the fridge, her Sniff prompt, a fart on its way
//   errand   he is fetching something: a girl asked him for food, or he carries some (until he gives it, or a while)
//   gap      a moment to himself after anything (longer after a scene or a session)
//   claim    an event is under way that has not shown itself yet (friends walking in for a story scene)
// What he does himself (talk, feed, sniff, the bed) is never held back. The runtime tells it what is on (`watchAttention`)
// and ticks it every frame; with none (tests, the studio) everything is quiet. Plain module state, no React.
import type { GirlId } from '../core/contracts.ts';

/**
 * What is on now: nothing, something in passing (a girl's fart and its Sniff prompt: no moment needed after it), something
 * small (a dialog, the fridge), something big (a scene, a session), or no game at all.
 */
export type Held = null | 'passing' | 'small' | 'big' | 'away';

export interface AttentionWatch {
  held(): Held;
  carrying(): boolean;
}

/** Seconds to himself after something small and after something big. */
export const GAP = 10;
export const BIG_GAP = 20;
/** Seconds an errand is waited for: a girl asked for food; food in his hands. */
export const ASKED_FOR = 60;
export const CARRIES_FOR = 90;

let watch: AttentionWatch | null = null;
let clock = 0;
let lastSmall = -Infinity;
let lastBig = -Infinity;
let errand: { girl: GirlId | null; left: number } | null = null;
let carried = false;
let claims = 0;

export function watchAttention(w: AttentionWatch | null): void {
  watch = w;
}

/** A fresh world (a new game, Continue, free play): nothing is going on. */
export function resetAttention(): void {
  lastSmall = -Infinity;
  lastBig = -Infinity;
  errand = null;
  carried = false;
  claims = 0;
}

/** Every frame, whatever is on screen. */
export function tickAttention(dt: number): void {
  if (!watch) return;
  clock += dt;
  const held = watch.held();
  const carries = watch.carrying();
  if (carries && !carried) errand = { girl: errand?.girl ?? null, left: CARRIES_FOR };
  else if (!carries && carried) {
    // Given (or put away): the errand is done, then a moment to himself.
    errand = null;
    lastSmall = clock;
  }
  carried = carries;
  if (held === 'small') lastSmall = clock;
  else if (held === 'big') lastBig = clock;
  else if (!held && errand) {
    errand.left -= dt;
    if (errand.left <= 0) errand = null;
  }
}

/** A girl asked him for food (a talk): nothing else starts while he sees to it. */
export function startErrand(girl: GirlId, seconds = ASKED_FOR): void {
  errand = { girl, left: seconds };
}

/** Who he is fetching for (null: nobody asked), or undefined with no errand. */
export const errandFor = (): GirlId | null | undefined => errand?.girl;

/** Nothing is on, no errand, and he has had a moment to himself (`gap` s; after a scene or a session longer). */
export function settled(gap = GAP): boolean {
  if (!watch) return true;
  return !watch.held() && !errand && clock - lastSmall >= gap && clock - lastBig >= Math.max(gap, gap >= GAP ? BIG_GAP : gap);
}

/** Whether something may start by itself now: settled, and no event is under way already. */
export const mayStart = (gap = GAP): boolean => settled(gap) && claims === 0;

/** An event is under way until the returned function is called (once). */
export function claimAttention(): () => void {
  claims++;
  let mine = true;
  return () => {
    if (!mine) return;
    mine = false;
    claims = Math.max(0, claims - 1);
  };
}
