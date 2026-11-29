// The session positions the lean runtime plays (docs/work/W3-W5 briefs: one file per position, one line each here).
// A position without an entry plays as the floor face-sit (E1's, until its own is baked).
import type { PositionId } from '../../core/contracts.ts';
import { bedFaceSit } from './bedFaceSit.ts';
import { dutchOven } from './dutchOven.ts';
import { floorFaceSit } from './floor.ts';
import type { LeanPosition } from './types.ts';

export const LEAN_POSITIONS: Partial<Record<PositionId, LeanPosition>> = {
  floor_facesit: floorFaceSit,
  bed_facesit: bedFaceSit,
  dutch_oven: dutchOven,
};

export function leanPosition(id: PositionId): LeanPosition {
  return LEAN_POSITIONS[id] ?? floorFaceSit;
}

export { afterOf, type AfterSession, type LeanPosition, type PositionStage } from './types.ts';
