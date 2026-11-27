// Every position's stage (docs/GAME_PLAN.md §5, §7.1): the session builds the one its request names. A position whose
// stage is not built yet plays as the floor face-sit (noted in game-runner/notes/LB.md).
import type { PositionId } from '../../core/contracts.ts';
import { bedStage, dutchOvenStage } from './bed.ts';
import { boxStage } from './box.ts';
import { chairStage } from './chair.ts';
import { floorStage } from './floor.ts';
import { seatBoxStage } from './seatBox.ts';
import { standingStage } from './standing.ts';
import type { StageBuilder } from './types.ts';

const STAGES: Partial<Record<PositionId, StageBuilder>> = {
  floor_facesit: floorStage,
  behind_chair: chairStage,
  seat_box: seatBoxStage,
  bed_facesit: bedStage,
  dutch_oven: dutchOvenStage,
  fart_box: boxStage,
  hip_sniff: standingStage,
  passing: standingStage,
};

/** The stage builder of a position. */
export function stageFor(position: PositionId): StageBuilder {
  return STAGES[position] ?? floorStage;
}

/** The positions with their own stage (the rest fall back to the floor face-sit). */
export const STAGED: readonly PositionId[] = Object.keys(STAGES) as PositionId[];
