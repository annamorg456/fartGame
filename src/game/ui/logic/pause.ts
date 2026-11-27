// The pause menu's pause (GAME_LANES LA 8): the world's frame logic stops (the phase is parked on 'loading', which the
// world driver ignores and the loading screen skips while paused) and the timeline holds; resuming restores both.
// LC: a real 'paused' flag in the world driver replaces the parking (notes "For the merge").
import { playback } from '../../../app/playback.ts';
import { game } from '../../world/store.ts';
import { logic } from './store.ts';

/** Parks the world (the pause menu with `menu`, or a request screen): frame logic stops, the timeline holds. */
function hold(on: boolean, menu: boolean): void {
  const g = game.get();
  const paused = logic.get().paused;
  if (on && !paused) {
    if (g.phase !== 'roam' && g.phase !== 'session') return;
    const playing = playback.get().playing;
    logic.set({ paused: { phase: g.phase, playing, menu }, ...(menu ? { overlay: 'pause' as const } : {}) });
    if (playing) playback.pause();
    game.set({ phase: 'loading' });
    if (document.pointerLockElement) document.exitPointerLock();
  } else if (!on && paused && paused.menu === menu) {
    logic.set({ paused: null, ...(menu ? { overlay: null } : {}) });
    game.set({ phase: paused.phase as typeof g.phase });
    if (paused.playing) playback.play();
  }
}

/** The pause menu (Esc). */
export const setPaused = (on: boolean): void => hold(on, true);

/** A request screen holds the world while it is up (released before a session it starts). */
export const holdWorld = (on: boolean): void => hold(on, false);
