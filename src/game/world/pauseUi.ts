// The lean runtime's Esc menu, as shared state (no React): open or not, its tab, and how many times it opened (the
// tutorial's "Esc for the menu" waits for it). It opens over free roam or a session, never over a dialog, the fridge,
// the free play picker or the tutorial's end card; the world holds while it is up (the store's `paused`).
import { create } from 'zustand';
import { useFreePlayUi } from './freePlayUi.ts';
import { game } from './store.ts';
import { useTutorialUi } from './tutorialUi.ts';

export type PauseTab = 'goals' | 'keys' | 'settings';

interface PauseUi {
  open: boolean;
  tab: PauseTab;
  /** Times it opened (counts only up). */
  opened: number;
}

export const usePauseUi = create<PauseUi>()(() => ({ open: false, tab: 'keys', opened: 0 }));

/** Whether the menu may open now. */
export function canPause(): boolean {
  const g = game.get();
  if (g.phase !== 'roam' && g.phase !== 'session') return false;
  return !g.dialog && !g.fridgeOpen && !g.paused && !useFreePlayUi.getState().open && !useTutorialUi.getState().card;
}

/** Opens the menu (the world holds); false when it may not open now. */
export function openPause(): boolean {
  if (usePauseUi.getState().open || !canPause()) return false;
  // The chapter's goals first in the story; free play and the tutorial have none.
  const g = game.get();
  usePauseUi.setState((s) => ({ open: true, tab: g.freePlay || g.tutorial ? 'keys' : 'goals', opened: s.opened + 1 }));
  game.set({ paused: true });
  if (typeof document !== 'undefined' && document.pointerLockElement) document.exitPointerLock();
  return true;
}

export function closePause(): void {
  if (!usePauseUi.getState().open) return;
  usePauseUi.setState({ open: false });
  game.set({ paused: false });
}
