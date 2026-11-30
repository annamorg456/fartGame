// Every position's stage (docs/GAME_PLAN.md §5, §7.1): the session builds the one its request names. A position whose
// stage is not built yet plays as the floor face-sit (noted in game-runner/notes/LB.md).
import type { GuyId, PositionId } from '../../core/contracts.ts';
import { bedStage, dutchOvenStage } from './bed.ts';
import { bedPillowStage, dutchFlatStage } from './bedProne.ts';
import { boardGameStage } from './boardGame.ts';
import { boxStage } from './box.ts';
import { chairStage } from './chair.ts';
import { closetStage } from './closet.ts';
import { floorStage } from './floor.ts';
import { floorFoursStage } from './floorFours.ts';
import { gasMaskStage } from './gasMask.ts';
import { bedRealSitStage, couchSitStage } from './realSit.ts';
import { seatBoxStage } from './seatBox.ts';
import { standingStage } from './standing.ts';
import { togetherStage } from './together.ts';
import type { StageBuilder } from './types.ts';

const STAGES: Partial<Record<PositionId, StageBuilder>> = {
  floor_facesit: floorStage,
  behind_chair: chairStage,
  seat_box: seatBoxStage,
  bed_facesit: bedStage,
  dutch_oven: dutchOvenStage,
  bed_pillow: bedPillowStage,
  dutch_flat: dutchFlatStage,
  fart_box: boxStage,
  hip_sniff: standingStage,
  passing: standingStage,
  couch_sit: couchSitStage,
  real_sit: bedRealSitStage,
  gas_mask: gasMaskStage,
  all_fours: closetStage,
};

/**
 * The stage builder of a position. The board game on faces is the floor face-sit with another guy beside him (the
 * contract has no position of its own for it: situation 'board_game', position 'floor_facesit', guys ['luca']).
 */
export function stageFor(position: PositionId, guys: readonly GuyId[] = [], place?: string): StageBuilder {
  if (position === 'floor_facesit' && guys.length) return boardGameStage;
  // All the girls on him at once (stages/together.ts).
  if (place === 'together') return (o) => togetherStage(o, position === 'bed_facesit' ? 'bed' : 'rug');
  // W5: on all fours where the floor face-sit happens (the rug, the kitchen floor): over his face on the floor; at the
  // closet (hide and seek) or anywhere else, the closet.
  if (position === 'all_fours' && (place === 'rug' || place === 'kitchen')) return floorFoursStage;
  return STAGES[position] ?? floorStage;
}

/** The positions with their own stage (the rest fall back to the floor face-sit). */
export const STAGED: readonly PositionId[] = Object.keys(STAGES) as PositionId[];
