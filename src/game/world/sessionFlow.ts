// The session's flow (docs/GAME_PLAN.md §4.2, §5): "want more?" → the floor face-sit document (scene/session.ts) and
// its live run (sessionRun.ts) → the result card → back to free roam, him getting up by the rug and her on the couch.
import type { SessionResult } from '../core/session.ts';
import { kitReady, resumeRoam } from './flow.ts';
import { roamWorld } from './roam.ts';
import { writeSlot } from './saveSlot.ts';
import { SessionRun, useSessionUi } from './sessionRun.ts';
import { game } from './store.ts';

let run: SessionRun | null = null;

/** Where he stands after a session (beside the rug), facing the couch. */
const AFTER = { x: -4.3, z: 2.55, yaw: 180 };

export async function startSession(): Promise<void> {
  const w = roamWorld();
  const save = game.get().save;
  if (!w || !save) return;
  try {
    const { kit } = await kitReady();
    const seed = Math.floor(save.time * 13 + save.stats.sessions * 101 + save.seed) >>> 0;
    const live = new kit.LiveSession({ him: save.him, dress: save.dress, preset: 'day', seed });
    w.sophie.hold();
    useSessionUi.setState({ result: null, passedOut: false, lastHit: null, pov: false });
    run = new SessionRun(live, seed);
    run.onDone = (result: SessionResult) => {
      game.set({ phase: 'result' });
      void writeSlot(game.get().save!);
      useSessionUi.setState({ result });
    };
    game.set({ phase: 'session', prompt: null, dialog: null, camMode: 'third' });
    run.start();
  } catch (error) {
    console.error(error);
    game.set({ error: error instanceof Error ? error.message : String(error) });
  }
}

/** One frame of the session (the world driver). */
export function sessionFrame(dt: number): void {
  run?.frame(dt);
}

/** The result card's Continue: back to the house. */
export function endSession(): void {
  run = null;
  useSessionUi.setState({ result: null, passedOut: false });
  void resumeRoam(AFTER, 'tv');
}
