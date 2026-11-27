// Dress levels (docs/GAME_PLAN.md §2): Dressed and Underwear work everywhere with POV on; Bare only inside sessions,
// under the film cameras, with POV off. Free roam and its cut scenes use Underwear when Bare was picked.
import type { DressLevel } from './types.ts';

/** Where the characters are: free roam (and its cut scenes) or inside a session. */
export type Stage = 'roam' | 'session';

/** The outfit a dress level gives on a stage. */
export function effectiveDress(dress: DressLevel, stage: Stage): DressLevel {
  return dress === 'bare' && stage !== 'session' ? 'underwear' : dress;
}

/** POV is available unless the session shows Bare. */
export function povAllowed(dress: DressLevel, stage: Stage): boolean {
  return effectiveDress(dress, stage) !== 'bare';
}
