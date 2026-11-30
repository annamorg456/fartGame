// C in a session (the user, 2026-11-30: "during any session, i can press c to cancel it, with a dialogue for confirmation,
// because sometimes i simply don't have enough gas"): the girl on him asks in the dialog box while everything waits; "keep
// going" goes on where it was (her own question, if one was up, comes back), "stop" ends it under a short dip and free
// roam follows. The gas she spent and his meter stay as they are; no result card, nothing for the records or the story.
// Also in the cut scene before it. Not in the tutorial (it waits for the session's end), nor once he is fainting. No React.
import type { FartGirlId } from '../core/contracts.ts';
import { GIRL_LOOKS } from '../data/girlLooks.ts';
import { input } from '../world/input.ts';
import { useSessionUi } from '../world/sessionUi.ts';
import { game } from '../world/store.ts';
import { lineFor } from '../world/talk.ts';
import { fadeTo } from './fade.ts';

export interface CancelDeps {
  /** The girl on him now (null: no session). */
  girl: () => FartGirlId | null;
  /** Ends it: the run's cancel() and free roam. */
  end: () => void;
  fade?: (opacity: number, seconds: number) => Promise<void>;
}

const DIP_OUT = 0.35;
const DIP_IN = 0.5;
/** Free roam is back by then (ms); the view clears in any case. */
const BACK_BY = 6000;

type Dialog = NonNullable<ReturnType<typeof game.get>['dialog']>;

/** Whether C may ask now: not on the card, not while he faints, not while a change is under way (a dip, with no box up). */
export function canAsk(g: { phase: string; paused: boolean; tutorial: unknown; dialog: unknown }, ui: { phase: string; passedOut: boolean; result: unknown }): boolean {
  if (g.paused || g.tutorial || ui.passedOut || ui.result) return false;
  if (g.phase !== 'session' && g.phase !== 'cutscene') return false;
  if (ui.phase === 'faint' || ui.phase === 'done') return g.phase === 'cutscene';
  return !(g.phase === 'session' && ui.phase === 'ask' && !g.dialog);
}

export class SessionCancel {
  private asking: Dialog | null = null;
  private before: Dialog | null = null;
  private ending = false;

  constructor(private readonly d: CancelDeps) {}

  /** One frame of a session (before its own): true while it waits for his answer, or ends. */
  frame(): boolean {
    if (this.ending) {
      input.endFrame();
      return true;
    }
    if (this.asking) {
      // Another box took its place (it should not): the session goes on.
      if (game.get().dialog !== this.asking) this.asking = null;
      else {
        input.endFrame();
        return true;
      }
    }
    if (!input.take('KeyC')) return false;
    const girl = this.d.girl();
    if (!girl || !canAsk(game.get(), useSessionUi.getState())) return false;
    this.ask(girl);
    input.endFrame();
    return true;
  }

  private ask(girl: FartGirlId): void {
    const up = game.get().dialog;
    // Her own question comes back after "keep going"; a line with nothing to pick goes by itself.
    this.before = up && up.choices.length ? up : null;
    const dialog: Dialog = {
      speaker: GIRL_LOOKS[girl].name,
      text: lineFor('session_cancel_ask', girl, 'Stopping already? Are you sure?'),
      choices: [{ id: 'stop', label: 'Yes, stop.' }, { id: 'go', label: 'No, keep going.' }],
      onPick: (id) => {
        this.asking = null;
        if (id === 'stop') void this.stop(girl);
        else if (this.before) game.set({ dialog: this.before });
        this.before = null;
      },
    };
    this.asking = dialog;
    game.set({ dialog });
  }

  private async stop(girl: FartGirlId): Promise<void> {
    const fade = this.d.fade ?? fadeTo;
    this.ending = true;
    try {
      await fade(1, DIP_OUT);
      this.d.end();
      for (let t = 0; t < BACK_BY && game.get().phase !== 'roam'; t += 50) await new Promise((r) => setTimeout(r, 50));
    } finally {
      this.ending = false;
      void fade(0, DIP_IN);
    }
    if (game.get().phase === 'roam') game.toast(`${GIRL_LOOKS[girl].name}: "${lineFor('session_cancelled', girl, 'Fine. Next time, then.')}"`, 3);
  }
}
