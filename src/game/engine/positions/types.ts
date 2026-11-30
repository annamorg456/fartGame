// A session position on the lean runtime (docs/work/W3-W5 briefs: "a registry of positions, one file per position, one
// line each in a list"): the baked beat library it plays (game-pack anims: a set per his body), what the house does
// while it plays (the floor's coffee table aside, the dutch oven's duvet over them) and where free roam picks up after
// it (the set's setup meta: `after`, `afterActivity`). engine/flow.ts startSession and endSession read it. No React.
import type { PositionId, SessionRequest } from '../../core/contracts.ts';
import type { HisLook } from '../../core/types.ts';
import type { ClipMeta } from '../assets.ts';
import type { ClipSet } from '../clips.ts';
import type { ScenePlayer } from '../scenePlayer.ts';
import type { LeanWorld } from '../world.ts';

/** The activities the lean free roam stages (engine/sophie.ts STAGED): where she goes after a session. */
export type RoamActivity = 'tv' | 'cook' | 'fridge' | 'phone';

export interface AfterSession {
  at: { x: number; z: number; yaw: number };
  activity: RoamActivity;
}

/** What a position set up for its session (undone at the end). */
export interface PositionStage {
  /** Every frame while the session plays (after the scene player's update). */
  frame?(dt: number): void;
  /** Before free roam comes back: put the house back (`end`: the session is over, else it goes on elsewhere). */
  leave(end?: boolean): void;
}

export interface LeanPosition {
  id: PositionId;
  /** The baked beat library for his body (pack.json `anims`). */
  set(look: HisLook, req?: SessionRequest): string;
  /** Her line in the dialog box as the session starts (W5: a data/lines key and its fallback). */
  startLine?: { key: string; fallback: string };
  /** Free roam after it when the set's meta does not say (the floor's rug spot, her TV). */
  after: AfterSession;
  /** The session's set is loaded and the scene player made: what the house does for it. */
  enter?(o: { world: LeanWorld; set: ClipSet; player: ScenePlayer }): Promise<PositionStage | null> | PositionStage | null;
}

/** The old runtime's after-activities as the lean free roam's (the bed's phone in bed: her phone on the couch). */
const ACTIVITY_OF: Record<string, RoamActivity> = { tv: 'tv', cook: 'cook', fridge: 'fridge', phone: 'phone', bed_phone: 'phone', eat: 'cook', game_desk: 'phone' };

/** Free roam after a session: the set's setup meta (game-pack anims), else the position's own. */
export function afterOf(pos: LeanPosition, setup: ClipMeta | undefined): AfterSession {
  const at = setup?.after as { x?: unknown; z?: unknown; yaw?: unknown } | undefined;
  const ok = !!at && typeof at.x === 'number' && typeof at.z === 'number' && typeof at.yaw === 'number';
  const activity = typeof setup?.afterActivity === 'string' ? ACTIVITY_OF[setup.afterActivity] : undefined;
  return {
    at: ok ? { x: at.x as number, z: at.z as number, yaw: at.yaw as number } : pos.after.at,
    activity: activity ?? pos.after.activity,
  };
}
