// The lean runtime's session positions beyond the floor face-sit (W5, docs/work/W5-box-and-closet.md "Shared code: keep
// it additive"): one file per position, one line each in positions/index.ts. A position says which requests it plays,
// its baked clip set for his body (game-pack anims), the contract position the session runs as (its stink strength and
// build-up: core/positions.ts) and her line as it starts. flow.ts startSession asks the registry first; the floor
// face-sit keeps its own path. Pure.
import type { PositionId, SessionRequest } from '../../core/contracts.ts';
import type { HisLook } from '../../core/types.ts';

export interface LeanPosition {
  /** The registry key. */
  id: string;
  /** The contract position the session runs as. */
  position: PositionId;
  /** Whether this position plays the request (its position, situation and room). */
  plays(req: SessionRequest): boolean;
  /** Its clip set for his body and the request's place. */
  set(look: HisLook, req: SessionRequest): string;
  /** Her line in the dialog box as the session starts (a data/lines key), if any. */
  startLine?: { key: string; fallback: string };
}
