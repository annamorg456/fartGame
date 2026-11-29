// The session positions the lean runtime plays (docs/work/W3-W5 briefs: one file per position, one line each here).
// A position without an entry plays as the floor face-sit (E1's, until its own is baked).
import type { PositionId } from '../../core/contracts.ts';
import { bedFaceSit } from './bedFaceSit.ts';
import { behindChair } from './behindChair.ts';
import { couchSit } from './couchSit.ts';
import { dutchOven } from './dutchOven.ts';
import { floorFaceSit } from './floor.ts';
import { gasMask } from './gasMask.ts';
import { realSit } from './realSit.ts';
import { seatBox } from './seatBox.ts';
import type { LeanPosition } from './types.ts';

export const LEAN_POSITIONS: Partial<Record<PositionId, LeanPosition>> = {
  floor_facesit: floorFaceSit,
  bed_facesit: bedFaceSit,
  dutch_oven: dutchOven,
  // W3: the seated ones.
  couch_sit: couchSit,
  behind_chair: behindChair,
  // E2B: the real sit on the bed, the seat box, the gas mask.
  real_sit: realSit,
  seat_box: seatBox,
  gas_mask: gasMask,
};

export function leanPosition(id: PositionId): LeanPosition {
  return LEAN_POSITIONS[id] ?? floorFaceSit;
}

export { afterOf, type AfterSession, type LeanPosition, type PositionStage } from './types.ts';
