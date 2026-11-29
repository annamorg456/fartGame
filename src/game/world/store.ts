// The game's live state for the UI and the world loop (zustand): the phase (title, creator, free roam, cut scene,
// session, result), the save being played, the camera mode, the on-screen prompt and dialog. Not the scene: that is
// the studio's document store, which the game fills with the house, a cut scene or a session.
import { create } from 'zustand';
import type { FoodId, SaveState } from '../core/types.ts';

export type Phase = 'boot' | 'title' | 'creator' | 'loading' | 'roam' | 'cutscene' | 'session' | 'result';

export interface Prompt {
  /** 'sniff': Sophie just farted (F); 'use': something to use nearby (E). */
  kind: 'sniff' | 'use';
  label: string;
  /** Game-clock seconds (performance.now / 1000) when it goes away; Infinity for an interaction prompt. */
  until: number;
}

export interface DialogChoice {
  id: string;
  label: string;
}

export interface Dialog {
  speaker: string;
  text: string;
  choices: DialogChoice[];
  /** Called with the picked choice id. */
  onPick: (id: string) => void;
}

export interface GameStore {
  phase: Phase;
  save: SaveState | null;
  camMode: 'third' | 'pov';
  prompt: Prompt | null;
  dialog: Dialog | null;
  /** A short line at the top of the screen (a hint, what just happened). */
  toast: { text: string; until: number } | null;
  /** The food he took from the fridge, until he gives it to her. */
  carrying: FoodId | null;
  /** The fridge menu is open. */
  fridgeOpen: boolean;
  /** The world holds (the pause menu, a request screen, the phone): no frame logic, the timeline paused. */
  paused: boolean;
  /** Free play (a scenario picked by the player): nothing is saved and nothing counts for the story. */
  freePlay: boolean;
  /** The guided tutorial (engine/tutorial.ts): its throwaway world is never saved; a fresh game follows it. */
  tutorial: boolean;
  /** Free roam's clock runs fast (T held). */
  fast: boolean;
  error: string | null;
}

export const useGame = create<GameStore>()(() => ({
  phase: 'boot',
  save: null,
  camMode: 'third',
  prompt: null,
  dialog: null,
  toast: null,
  carrying: null,
  fridgeOpen: false,
  paused: false,
  freePlay: false,
  tutorial: false,
  fast: false,
  error: null,
}));

export const game = {
  get: useGame.getState,
  set: useGame.setState,
  /** Updates the save in place (a new object, so the HUD re-renders). */
  patchSave(patch: (s: SaveState) => SaveState): void {
    const s = useGame.getState().save;
    if (s) useGame.setState({ save: patch(s) });
  },
  /** Whether the save may be written: not in free play or the tutorial (their worlds are thrown away). */
  saves(): boolean {
    const g = useGame.getState();
    return !g.freePlay && !g.tutorial;
  },
  toast(text: string, seconds = 3): void {
    useGame.setState({ toast: { text, until: performance.now() / 1000 + seconds } });
  },
};
