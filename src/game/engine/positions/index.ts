// The lean runtime's session positions besides E1's floor face-sit (docs/work/W3-seated.md "a registry of positions"):
// one file per position, one line each below. A position not listed plays as the floor face-sit (its set and stage).
import type { PositionId } from '../../core/contracts.ts';
import type { HisLook } from '../../core/types.ts';
import type { ClipSet } from '../clips.ts';
import { behindChair } from './behindChair.ts';
import { couchSit } from './couchSit.ts';
import type { LeanPosition } from './types.ts';

export type { LeanPosition } from './types.ts';

export const POSITIONS: readonly LeanPosition[] = [
  couchSit,
  behindChair,
];

export const leanPosition = (id: PositionId): LeanPosition | null => POSITIONS.find((p) => p.id === id) ?? null;

/** The clip set a position plays for his body (null: not in the registry, the floor face-sit's). */
export function positionSet(id: PositionId, look: HisLook): string | null {
  const p = leanPosition(id);
  return p ? `${p.set}-${look.body}` : null;
}

export type LeanActivity = 'tv' | 'cook' | 'fridge' | 'phone';

/** Where free roam picks up after a session: his spot (degrees), her activity, the baked pieces it hid. */
export interface SessionPlace {
  at: { x: number; z: number; yaw: number };
  activity: LeanActivity;
  hide: string[];
}

/** E1's floor face-sit on the rug: beside it, Sophie back on the couch. */
export const RUG_PLACE: SessionPlace = { at: { x: -4.3, z: 2.55, yaw: 180 }, activity: 'tv', hide: [] };

const ACTIVITIES: readonly LeanActivity[] = ['tv', 'cook', 'fridge', 'phone'];

/** The place a set's setup meta names (a set without one: the rug's). */
export function placeOf(set: ClipSet): SessionPlace {
  const meta = set.meta['setup/him'];
  const after = meta?.after as { x: number; z: number; yaw: number } | undefined;
  if (!after) return RUG_PLACE;
  const activity = ACTIVITIES.includes(meta?.afterActivity as LeanActivity) ? (meta!.afterActivity as LeanActivity) : 'tv';
  const hide = Array.isArray(meta?.hide) ? (meta!.hide as unknown[]).filter((h): h is string => typeof h === 'string') : [];
  return { at: { x: after.x, z: after.z, yaw: after.yaw }, activity, hide };
}
