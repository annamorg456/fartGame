// The session positions the lean runtime plays (docs/work/W3-W5 briefs: one file per position, one line each here).
// A position without an entry plays as the floor face-sit (E1's, until its own is baked).
import type { PositionId, SessionRequest } from '../../core/contracts.ts';
import { bedFaceSit } from './bedFaceSit.ts';
import { bedPillow, dutchFlat } from './bedPillow.ts';
import { behindChair } from './behindChair.ts';
import { closetPosition } from './closet.ts';
import { couchSit } from './couchSit.ts';
import { dutchOven } from './dutchOven.ts';
import { fartBoxPosition } from './fartBox.ts';
import { floorFaceSit } from './floor.ts';
import { floorFoursPosition, FOURS_ROOMS } from './floorFours.ts';
import { gasMask } from './gasMask.ts';
import { hipSniff } from './hipSniff.ts';
import { realSit } from './realSit.ts';
import { seatBox } from './seatBox.ts';
import type { LeanPosition } from './types.ts';

export const LEAN_POSITIONS: Partial<Record<PositionId, LeanPosition>> = {
  floor_facesit: floorFaceSit,
  bed_facesit: bedFaceSit,
  dutch_oven: dutchOven,
  bed_pillow: bedPillow,
  dutch_flat: dutchFlat,
  // W3: the seated ones.
  couch_sit: couchSit,
  behind_chair: behindChair,
  // E2B: the real sit on the bed, the seat box, the gas mask.
  real_sit: realSit,
  seat_box: seatBox,
  gas_mask: gasMask,
  // E3A: the hip sniff.
  hip_sniff: hipSniff,
  // W5: his head in the glass box; her on all fours in the closet (on the floor in the floor face-sit's rooms, below).
  fart_box: fartBoxPosition,
  all_fours: closetPosition,
};

/** The position a session plays (`req`: all fours is on the floor in the living room and the kitchen, else the closet). */
export function leanPosition(id: PositionId, req?: SessionRequest): LeanPosition {
  if (id === 'all_fours' && FOURS_ROOMS.includes(req?.room ?? '')) return floorFoursPosition;
  return LEAN_POSITIONS[id] ?? floorFaceSit;
}

export { afterOf, type AfterSession, type LeanPosition, type PositionStage } from './types.ts';
