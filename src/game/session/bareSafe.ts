// The film camera rule in sessions (CLAUDE.md fixed rules; docs/GAME_PLAN.md §2): no camera shows a bare woman from the
// front below the shoulders. Every stage hand-places its lenses beside, behind or above her; this guard is the check
// behind them: with Bare, a lens in front of her (within FRONT_ARC of the way she faces, seen from her hips) that has
// her hips in its frame is only allowed when it frames her head and shoulders (aimed at shoulder height or above, a
// long lens, close). A side view (60° or more off her facing) is the films' side shot. Pure, unit-tested.
import type { Vec3 } from '../../document/types.ts';

/** Half the arc in front of her (degrees) where a lens sees her front. */
export const FRONT_ARC = 60;
/** The game's frame: 16:9, the vertical field of view from a 24 mm film height (degrees of margin added). */
const ASPECT = 16 / 9;
const FRAME_MARGIN = 6;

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

/** True when her hips are inside the lens's frame (its horizontal field of view, a few degrees of margin). */
export function inFrame(lens: Lens, her: Her): boolean {
  const v = [lens.target[0] - lens.eye[0], lens.target[1] - lens.eye[1], lens.target[2] - lens.eye[2]];
  const h = [her.at[0] - lens.eye[0], her.at[1] - lens.eye[1], her.at[2] - lens.eye[2]];
  const nv = Math.hypot(v[0]!, v[1]!, v[2]!);
  const nh = Math.hypot(h[0]!, h[1]!, h[2]!);
  if (nv < 1e-6 || nh < 1e-6) return true;
  const angle = (Math.acos(Math.max(-1, Math.min(1, (v[0]! * h[0]! + v[1]! * h[1]! + v[2]! * h[2]!) / (nv * nh)))) * 180) / Math.PI;
  const halfV = Math.atan(12 / lens.mm);
  const halfH = (Math.atan(ASPECT * Math.tan(halfV)) * 180) / Math.PI;
  return angle < halfH + FRAME_MARGIN;
}

/** A head-and-shoulders framing: aimed at her shoulders or above, a long lens (45 mm or more), within 1.4 m. */
export function headAndShoulders(lens: Lens, her: Her): boolean {
  const d = Math.hypot(lens.eye[0] - lens.target[0], lens.eye[1] - lens.target[1], lens.eye[2] - lens.target[2]);
  return lens.target[1] >= her.shoulderY - 0.02 && lens.mm >= 45 && d <= 1.4;
}

/** Whether a lens may be used with Bare: not in front of her, she is out of its frame, or only her head and shoulders. */
export function bareSafe(lens: Lens, her: Her): boolean {
  return !inFrontOf(lens, her) || !inFrame(lens, her) || headAndShoulders(lens, her);
}
