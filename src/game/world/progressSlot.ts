// The story's own save slot (GAME_LANES LA 5): the Progress in IndexedDB next to the game save (world/saveSlot.ts),
// tied to it by the save's seed (a new game starts a new progress). LC may fold it into the save later.
import { idbGet, idbSet } from '../../persistence/idb.ts';
import { newProgress, parseProgress, type Progress } from '../core/progress.ts';
import { game } from './store.ts';

const KEY = 'pass-out.progress.1';

/** The progress of the save with `seed` (a fresh one when none is stored for it). */
export async function loadProgress(seed: number): Promise<Progress> {
  try {
    return parseProgress(await idbGet<unknown>(KEY), seed) ?? newProgress(seed);
  } catch {
    return newProgress(seed);
  }
}

export async function writeProgress(p: Progress): Promise<boolean> {
  // Free play and the tutorial give no progress.
  if (!game.saves()) return true;
  try {
    return await idbSet(KEY, p);
  } catch {
    return false;
  }
}
