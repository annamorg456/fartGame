// The one save slot (docs/GAME_PLAN.md §12.2): the save in IndexedDB (the studio's kv store, the game's own key; the
// game page has its own origin port, so it never meets the studio's data). Written on the way through the game (after
// a session, a meal, every game hour) and read by Continue.
import { idbDelete, idbGet, idbSet } from '../../persistence/idb.ts';
import { parseSave } from '../core/save.ts';
import type { SaveState } from '../core/types.ts';
import { game } from './store.ts';

const KEY = 'pass-out.save.1';

export async function loadSlot(): Promise<SaveState | null> {
  try {
    return parseSave(await idbGet<unknown>(KEY));
  } catch {
    return null;
  }
}

export async function writeSlot(save: SaveState): Promise<boolean> {
  // Free play and the tutorial save nothing (the real save stays as it was).
  if (!game.saves()) return true;
  try {
    return await idbSet(KEY, save);
  } catch {
    return false;
  }
}

export async function clearSlot(): Promise<void> {
  try {
    await idbDelete(KEY);
  } catch {
    // Storage blocked: nothing to clear.
  }
}
