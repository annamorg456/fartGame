// The film camera rule in sessions (CLAUDE.md fixed rules; docs/GAME_PLAN.md §2): no camera shows a bare woman from the
// front below the shoulders. Every stage hand-places its lenses beside, behind or above her; this guard is the check
// behind them: with Bare, a lens in front of her (within FRONT_ARC of the way she faces) is only allowed when it frames
// her head and shoulders (aimed at shoulder height or above, a long lens, close). Pure, unit-tested.
import type { Vec3 } from '../../document/types.ts';

/** Half the arc in front of her (degrees) where a lens sees her front. */
export const FRONT_ARC = 75;

export interface Lens {
  eye: Vec3;
  target: Vec3;
  mm: number;
}

export interface Her {
  /** Her hips (the middle of her seat). */
  at: Vec3;
  /** The floor direction she faces (unit or not). */
  facing: Vec3;
  /** Her shoulders' height (world y). */
  shoulderY: number;
}

/** True when `lens` is in front of her: its eye within FRONT_ARC of her facing, seen from her hips. */
export function inFrontOf(lens: Lens, her: Her): boolean {
  const dx = lens.eye[0] - her.at[0];
  const dz = lens.eye[2] - her.at[2];
  const d = Math.hypot(dx, dz);
  const f = Math.hypot(her.facing[0], her.facing[2]);
  if (d < 1e-6 || f < 1e-6) return false;
  const cos = (dx * her.facing[0] + dz * her.facing[2]) / (d * f);
  return cos > Math.cos((FRONT_ARC * Math.PI) / 180);
}

/** A head-and-shoulders framing: aimed at her shoulders or above, a long lens (45 mm or more), within 1.4 m. */
export function headAndShoulders(lens: Lens, her: Her): boolean {
  const d = Math.hypot(lens.eye[0] - lens.target[0], lens.eye[1] - lens.target[1], lens.eye[2] - lens.target[2]);
  return lens.target[1] >= her.shoulderY - 0.02 && lens.mm >= 45 && d <= 1.4;
}

/** Whether a lens may be used with Bare: not in front of her, or only her head and shoulders. */
export function bareSafe(lens: Lens, her: Her): boolean {
  return !inFrontOf(lens, her) || headAndShoulders(lens, her);
}
