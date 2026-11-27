// Lane LA's live UI state (zustand): the story's progress, the settings, which of LA's overlays is open (the pause
// menu, the phone, a request screen, an escalation question), the hint on screen, the chapter banner, the director's
// last events. The game store (world/store.ts) keeps the phase, the save and the dialog.
import { create } from 'zustand';
import type { EscalationChoice, EscalationQuestion, GameEvent } from '../../core/contracts.ts';
import type { Progress } from '../../core/progress.ts';
import { DEFAULT_SETTINGS, type Settings } from '../../core/settings.ts';

export type Overlay = null | 'pause' | 'settings' | 'keys' | 'goals' | 'phone';

export interface LogicStore {
  progress: Progress | null;
  settings: Settings;
  overlay: Overlay;
  /** The hint on screen (id and text) and since when (performance.now ms). */
  hint: { id: string; text: string; since: number } | null;
  /** "Chapter 2 · Chiara's friends" for a few seconds when a chapter begins. */
  banner: { title: string; blurb: string; until: number } | null;
  /** An escalation question waiting for his answer. */
  question: { q: EscalationQuestion; answer: (c: EscalationChoice) => void } | null;
  /** The director's latest events (newest last). */
  events: Array<{ time: number; event: GameEvent }>;
  /** The world is parked (the pause menu, or a request screen): the phase and playback to restore. */
  paused: { phase: string; playing: boolean; menu: boolean } | null;
  /** Food on its way from the phone app: what, and the game time it lands in the fridge. */
  deliveries: Array<{ food: string; at: number }>;
}

export const useLogic = create<LogicStore>()(() => ({
  progress: null,
  settings: DEFAULT_SETTINGS,
  overlay: null,
  hint: null,
  banner: null,
  question: null,
  events: [],
  paused: null,
  deliveries: [],
}));

export const logic = {
  get: useLogic.getState,
  set: useLogic.setState,
  patchProgress(f: (p: Progress) => Progress): void {
    const p = useLogic.getState().progress;
    if (p) useLogic.setState({ progress: f(p) });
  },
};

/** Shows an escalation question over the session and resolves with his answer (LB's live session calls it). */
export function askInSession(q: EscalationQuestion): Promise<EscalationChoice> {
  return new Promise((resolve) => {
    useLogic.setState({
      question: {
        q,
        answer: (c) => {
          useLogic.setState({ question: null });
          resolve(c);
        },
      },
    });
  });
}
