// Dress levels (docs/GAME_PLAN.md §2): Dressed and Underwear work everywhere; Bare only inside sessions. Free roam and
// its cut scenes use Underwear when Bare was picked. POV works with every level (the user, 2026-11-29: "allow pov even
// on bare, the reason is that there are no genitals anyway": the models have none, so Bare no longer turns POV off).
import type { DressLevel } from './types.ts';

/** Where the characters are: free roam (and its cut scenes) or inside a session. */
export type Stage = 'roam' | 'session';

/** The outfit a dress level gives on a stage. */
export function effectiveDress(dress: DressLevel, stage: Stage): DressLevel {
  return dress === 'bare' && stage !== 'session' ? 'underwear' : dress;
}

/** POV is available with every dress level, Bare included (kept as the one place callers ask). */
export function povAllowed(_dress: DressLevel, _stage: Stage): boolean {
  return true;
}
