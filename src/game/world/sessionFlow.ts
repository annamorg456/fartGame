// The session's flow (docs/GAME_PLAN.md §4.2, §5): a session request (the situation, the position, the girls) → the
// session document (scene/session.ts) and its live run (sessionRun.ts) → the result card → back to free roam, him
// getting up by the rug and her on the couch. `startSession` resolves with the outcome once the card is closed
// (SceneHost.startSession).
import type { FartGirlId, SessionHooks, SessionOutcome, SessionRequest } from '../core/contracts.ts';
import type { SessionResult } from '../core/session.ts';
import { kitReady, presetNow, resumeRoam } from './flow.ts';
import { roamWorld } from './roam.ts';
import { writeSlot } from './saveSlot.ts';
import { SessionRun, useSessionUi } from './sessionRun.ts';
import { game } from './store.ts';

let run: SessionRun | null = null;
let pending: { req: SessionRequest; resolve: (o: SessionOutcome) => void; result: SessionResult | null; started: number } | null = null;

/** Where he stands after a session (beside the rug), facing the couch. */
const AFTER = { x: -4.3, z: 2.55, yaw: 180 };

const DEFAULT_REQUEST: SessionRequest = { situation: 'want_more', position: 'floor_facesit', girls: ['sophie'] };

/** A session is running (or its card is up). */
export const sessionRunning = (): boolean => pending !== null;

export async function startSession(req: SessionRequest = DEFAULT_REQUEST, hooks: SessionHooks = {}): Promise<SessionOutcome> {
  const w = roamWorld();
  const save = game.get().save;
  const girl: FartGirlId = req.girls[0] ?? 'sophie';
  const failed = (): SessionOutcome => ({ outcome: 'done', farts: 0, deadly: 0, longestRun: 0, seconds: 0, girls: req.girls, position: req.position });
  if (!w || !save || pending) return failed();
  try {
    const { kit } = await kitReady();
    const seed = Math.floor(save.time * 13 + save.stats.sessions * 101 + save.seed) >>> 0;
    const live = new kit.LiveSession({ him: save.him, dress: save.dress, preset: presetNow(), seed, girl });
    for (const g of w.household.present()) g.hold();
    useSessionUi.setState({ result: null, passedOut: false, lastHit: null, pov: false, girl });
    run = new SessionRun(live, seed, girl, hooks);
    const done = new Promise<SessionOutcome>((resolve) => {
      pending = { req, resolve, result: null, started: performance.now() };
    });
    run.onDone = (result: SessionResult) => {
      game.set({ phase: 'result' });
      void writeSlot(game.get().save!);
      useSessionUi.setState({ result });
      if (pending) pending.result = result;
    };
    game.set({ phase: 'session', prompt: null, dialog: null, camMode: 'third' });
    run.start();
    return await done;
  } catch (error) {
    console.error(error);
    game.set({ error: error instanceof Error ? error.message : String(error) });
    pending = null;
    return failed();
  }
}

/** One frame of the session (the world driver). */
export function sessionFrame(dt: number): void {
  run?.frame(dt);
}

/** The result card's Continue: back to the house. */
export function endSession(): void {
  const p = pending;
  run = null;
  pending = null;
  useSessionUi.setState({ result: null, passedOut: false });
  const girl = p?.req.girls[0] ?? 'sophie';
  void resumeRoam(AFTER, undefined, { [girl]: 'tv' });
  if (p) {
    const r = p.result;
    p.resolve({
      outcome: r ? r.outcome : 'done', farts: r?.record.farts ?? 0, deadly: r?.record.deadly ?? 0, longestRun: r?.record.longestRun ?? 0,
      seconds: r?.record.faintAt ?? Math.round((performance.now() - p.started) / 1000), girls: p.req.girls, position: p.req.position,
    });
  }
}
