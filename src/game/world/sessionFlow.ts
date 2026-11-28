// The session's flow (docs/GAME_PLAN.md §4.2, §5): a session request (the situation, the position, the girls) → the
// session document on that position's stage (scene/session.ts, scene/stages) and its live run (sessionRun.ts) → the
// result card → back to free roam, him beside the stage and the girls in an activity near it. `startSession` resolves
// with the outcome once the card is closed (SceneHost.startSession). The sister is never in a session.
import { isFartGirl, type FartGirlId, type SessionChange, type SessionHooks, type SessionOutcome, type SessionRequest } from '../core/contracts.ts';
import type { SessionResult } from '../core/session.ts';
import { GIRL_LOOKS } from '../data/girlLooks.ts';
import { kitReady, presetNow, resumeRoam } from './flow.ts';
import { roamWorld } from './roam.ts';
import { writeSlot } from './saveSlot.ts';
import { SessionRun, useSessionUi } from './sessionRun.ts';
import { apply } from './sessionTalk.ts';
import { emitWorld } from './events.ts';
import { spokeRecently } from './talkScene.ts';
import { cellAt } from './lightPlan.ts';
import { setSceneFocus } from './houseLights.ts';
import { game } from './store.ts';

let run: SessionRun | null = null;
let pending: { req: SessionRequest; resolve: (o: SessionOutcome) => void; result: SessionResult | null; started: number } | null = null;

const DEFAULT_REQUEST: SessionRequest = { situation: 'want_more', position: 'floor_facesit', girls: ['sophie'] };

let defaultHooks: ((req: SessionRequest) => SessionHooks) | null = null;

/**
 * The story's hooks for every session (lane LA's escalation questions): sessions the world starts by itself (the
 * "want more?" after a sniff) get them too. A caller's own hooks win (a request's fart listener, its own questions).
 */
export function setDefaultSessionHooks(fn: ((req: SessionRequest) => SessionHooks) | null): void {
  defaultHooks = fn;
}

/** A session is running (or its card is up). */
export const sessionRunning = (): boolean => pending !== null;

/** Applies a change to the running session from outside (the scene host, a dev hook). */
export function changeSession(change: SessionChange): void {
  if (run) apply(run, change);
}

export async function startSession(req: SessionRequest = DEFAULT_REQUEST, hooks: SessionHooks = {}): Promise<SessionOutcome> {
  const w = roamWorld();
  const save = game.get().save;
  // Never the sister (the contract's FartGirlId already says so; a stray id from data is dropped here too).
  const girls = req.girls.filter((g) => isFartGirl(g));
  const failed = (): SessionOutcome => ({ outcome: 'done', farts: 0, deadly: 0, longestRun: 0, seconds: 0, girls: req.girls, position: req.position });
  if (!w || !save || pending || !girls.length) return failed();
  const request: SessionRequest = { ...req, girls };
  const allHooks: SessionHooks = { ...(defaultHooks?.(request) ?? {}), ...hooks };
  try {
    const { kit } = await kitReady();
    const seed = Math.floor(save.time * 13 + save.stats.sessions * 101 + save.seed) >>> 0;
    // A rated round's guys judge (standing by); anywhere else they lie beside him (the board game, the duel).
    const judging = (r: SessionRequest): boolean => r.mode === 'rate';
    const build = (r: SessionRequest) => new kit.LiveSession({
      him: save.him, dress: save.dress, preset: presetNow(), seed, position: r.position, girls: r.girls,
      guys: judging(r) ? [] : r.guys, judges: judging(r) ? r.guys : [],
    });
    const live = build(request);
    for (const g of w.household.present()) g.hold();
    // The sister leaves the room when it starts there ("ugh, I'm out"), unless she just said so in a talk scene.
    const sister = w.household.get('chiara');
    const cells = (w.registry.get('room.house')?.room?.cells ?? []).map((c) => ({ id: c.id, rect: c.rect }));
    const sameRoom = cellAt(cells, sister.x, sister.z) === cellAt(cells, live.stage.focus[0], live.stage.focus[2]);
    if (sister.present && sameRoom && !spokeRecently('chiara')) game.toast(`${GIRL_LOOKS.chiara.name}: "Ugh. I'm out."`, 3);
    useSessionUi.setState({ result: null, passedOut: false, lastHit: null, pov: false, girl: girls[0]! });
    const friends = (): FartGirlId[] => w.household.present().map((g) => g.id).filter((id): id is FartGirlId => isFartGirl(id) && !run?.req.girls.includes(id));
    run = new SessionRun(live, seed, request, allHooks, build, friends);
    const done = new Promise<SessionOutcome>((resolve) => {
      pending = { req: request, resolve, result: null, started: performance.now() };
    });
    run.onDone = (result: SessionResult) => {
      void writeSlot(game.get().save!);
      if (pending) pending.result = result;
      // A rated round or a guess has no result card: its screen follows at once (the request's runner).
      if (run?.modes.screenAfter) {
        endSession();
        return;
      }
      game.set({ phase: 'result' });
      useSessionUi.setState({ result });
    };
    game.set({ phase: 'session', prompt: null, dialog: null, camMode: 'third' });
    setSceneFocus({ x: live.stage.focus[0], z: live.stage.focus[2] });
    run.start();
    return await done;
  } catch (error) {
    console.error(error);
    game.set({ error: error instanceof Error ? error.message : String(error) });
    pending = null;
    run = null;
    return failed();
  }
}

/** Ends the running session now (dev hooks, the smoke check): the card, then back to the house. */
export function abortSession(): void {
  run?.finish('survived');
  endSession();
}

/** Drops the running session without a result (back to the title from the pause menu): nothing is applied. */
export function dropSession(): void {
  const p = pending;
  run = null;
  pending = null;
  useSessionUi.setState({ result: null, passedOut: false });
  p?.resolve({ outcome: 'done', farts: 0, deadly: 0, longestRun: 0, seconds: 0, girls: p.req.girls, position: p.req.position });
}

/** One frame of the session (the world driver). */
export function sessionFrame(dt: number): void {
  run?.frame(dt);
}

/** The result card's Continue: back to the house. */
export function endSession(): void {
  const p = pending;
  const r = run;
  run = null;
  pending = null;
  useSessionUi.setState({ result: null, passedOut: false });
  const stage = r?.stage;
  const after = stage?.after ?? { x: -4.3, z: 2.55, yaw: 180 };
  const place = Object.fromEntries((r?.req.girls ?? ['sophie']).map((g) => [g, stage?.afterActivity ?? 'tv']));
  void resumeRoam(after, undefined, place);
  if (p) {
    const res = p.result;
    const outcome: SessionOutcome = {
      outcome: res ? res.outcome : 'done', farts: res?.record.farts ?? 0, deadly: res?.record.deadly ?? 0, longestRun: res?.record.longestRun ?? 0,
      seconds: res?.record.faintAt ?? Math.round((performance.now() - p.started) / 1000), girls: r?.req.girls ?? p.req.girls, position: r?.req.position ?? p.req.position,
    };
    if (res?.duel) outcome.duel = res.duel;
    p.resolve(outcome);
    // The story counts a session that played (its real situation, every position, every girl in it).
    if (res) {
      emitWorld({
        kind: 'session', outcome: res.outcome, situation: r?.req.situation ?? p.req.situation, position: outcome.position, girls: outcome.girls,
        positions: [...(r?.used ?? [outcome.position])],
      });
    }
  }
}
