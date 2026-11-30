// What an escalation answer changes in the world of a running lean session (E3A; docs/GAME_PLAN.md §5): another position
// or room (a dip to black: the old position's house changes undone, the new one's library, props and stage, the session
// carries on with its meter, gas and girls), or a friend joining (the bench: she watches and takes her turns). flow.ts
// owns the session's state and hands it in. No React.
import type { FartGirlId, PositionId, RoomId, SessionChange, SessionRequest } from '../core/contracts.ts';
import type { DressLevel, HisLook } from '../core/types.ts';
import { GIRL_LOOKS } from '../data/girlLooks.ts';
import { floorPlaceOfRoom } from '../scene/stages/floorPlaces.ts';
import { game } from '../world/store.ts';
import type { GamePack } from './assets.ts';
import { sessionSet } from './cast.ts';
import { clipSet } from './clips.ts';
import { fadeTo } from './fade.ts';
import { afterOf, type AfterSession, LEAN_POSITIONS, leanPosition, type PositionStage } from './positions/index.ts';
import { positionParts, sayStartLine } from './positionSession.ts';
import type { LeanRoam } from './roam.ts';
import type { ScenePlayer } from './scenePlayer.ts';
import type { LeanSessionRun } from './session.ts';
import { type Bench, makeBench } from './sessionTurns.ts';
import type { LeanWorld } from './world.ts';

const DIP = 0.4;

/** The session's state in flow.ts. */
export interface ChangeCtx {
  w: LeanWorld;
  roam: LeanRoam;
  player: ScenePlayer;
  pack: GamePack;
  run: LeanSessionRun;
  req: SessionRequest;
  look: HisLook;
  dress: DressLevel;
  stage: () => PositionStage | null;
  setStage: (s: PositionStage | null) => void;
  setAfter: (a: AfterSession) => void;
  setBench: (b: Bench) => void;
  bench: () => Bench | null;
}

/** Whether the lean runtime can play a change (its position has a library of its own; breaks, turns and joins always). */
export function canChange(change: SessionChange): boolean {
  const to = change.kind === 'position' ? change.to : change.kind === 'room' ? change.position : null;
  return to === null || !!LEAN_POSITIONS[to];
}

/** Another position (and room): under a dip to black the session goes on there. */
async function changeStage(c: ChangeCtx, to: PositionId, room?: RoomId): Promise<void> {
  const req: SessionRequest = { ...c.req, position: to, ...(room ? { room } : {}) };
  const floor = to === 'floor_facesit';
  const pos = leanPosition(to, req);
  // Loaded before the dip: the black is short.
  const set = await clipSet(floor ? sessionSet(c.look, floorPlaceOfRoom(req.room)) : pos.set(c.look, req));
  await fadeTo(1, DIP);
  try {
    c.stage()?.leave();
    c.setStage(null);
    const parts = await positionParts(c.w, set, req, c.look, floor ? null : pos, false);
    c.setStage((await pos.enter?.({ world: c.w, set, player: c.player })) ?? null);
    c.setAfter(afterOf(pos, set.meta['setup/him']));
    c.run.switchTo(set, pos.id);
    c.bench()?.moved(pos.id);
    c.stage()?.frame?.(0);
    sayStartLine(parts, c.run.girlNow);
  } finally {
    await fadeTo(0, DIP);
  }
}

/** A friend joins: she watches, the turns begin. */
async function join(c: ChangeCtx, girl: FartGirlId): Promise<void> {
  const now = c.run.girlNow;
  const others = c.run.girlIds.filter((g) => g !== now);
  await fadeTo(1, DIP);
  try {
    const bench = await makeBench({
      girls: [now, ...others, girl], roam: c.roam, sophie: c.w.sophie!, pack: c.pack, dress: c.dress, time: game.get().save?.time ?? 0,
      player: c.player, bare: () => c.run.bare, position: () => c.run.positionNow,
    });
    if (!bench) return;
    c.setBench(bench);
    c.run.join(girl);
    game.toast(`${GIRL_LOOKS[girl].name} joins in.`, 2.6);
  } finally {
    await fadeTo(0, DIP);
  }
}

/** Applies a change that is the world's (a position, a room, a join); a failed one leaves the session as it was. */
export async function applyChange(c: ChangeCtx, change: SessionChange): Promise<void> {
  try {
    if (change.kind === 'position') await changeStage(c, change.to);
    else if (change.kind === 'room') await changeStage(c, change.position, change.to);
    else if (change.kind === 'join') await join(c, change.girl);
  } catch (error) {
    console.error('session change', change, error);
    game.toast('She changes her mind.', 2);
  }
}
