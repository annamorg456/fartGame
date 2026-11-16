// Back fit (SPEC §43.1, QR1): a seated torso leans until its back touches the backrest and, without one, keeps the
// clip's own lean unless it is more than FREE_LEAN from upright; the per-character slouch rounds the upper back. Given
// the hip joints, a lean is shared between the pelvis (rolling about the hips) and the spine, whose added extension is
// capped (the whole lean in the lumbar and thoracic spine arched sway-backs on top of the clip's pelvic tilt). Angles
// are in the seat's y–z plane (rotation about the seat's left axis); positive `lean` = the top moves back. Pure.
import type { Backrest, Vec3 } from './support.ts';

/** The spine never leans back more than this, nor forward more than MAX_FORWARD (rad). */
export const MAX_LEAN_BACK = (25 * Math.PI) / 180;
export const MAX_FORWARD = (15 * Math.PI) / 180;
/** Upright without a backrest: this slight forward lean (rad). */
export const UPRIGHT = (3 * Math.PI) / 180;
/** Without a backrest, a torso within this of upright (either way) keeps the clip's lean (rad). */
export const FREE_LEAN = (12 * Math.PI) / 180;
/** Share of a lean the pelvis takes when the hips are given (the thighs counter-rotate, the knees stay). */
export const PELVIS_SHARE = 0.5;
/** The spine never extends more than this beyond the clip's curve (rad); more lean back goes to the pelvis. */
export const MAX_SPINE_EXTENSION = (8 * Math.PI) / 180;
/** Slouch 1 = this much extra forward flex of the upper back (rad, spread over spine_02 and spine_03). */
export const SLOUCH_FLEX = (22 * Math.PI) / 180;
/** Share of a lean per spine bone (spine_01, spine_02, spine_03). */
export const SPINE_SHARES: readonly [number, number, number] = [0.4, 0.35, 0.25];
/** The neck turns back this share of the lean so the gaze stays level. */
export const NECK_COUNTER = 0.6;

/** Lean of a torso from vertical (rad; positive = leaning back), from the pivot (pelvis) to the chest. */
export function torsoLean(pivot: Vec3, chest: Vec3): number {
  return Math.atan2(-(chest[2] - pivot[2]), chest[1] - pivot[1]);
}

/** The backrest's z (seat space, negative = behind) at height y. */
export function backrestZ(backrest: Backrest, y: number): number {
  return -(backrest.distance + (y - backrest.y) * Math.tan((backrest.angleDeg * Math.PI) / 180));
}

/** Rotates `p` about the left axis through `pivot` by `lean` (positive = the top moves back, −z). */
export function leanPoint(p: Vec3, pivot: Vec3, lean: number): Vec3 {
  const dy = p[1] - pivot[1];
  const dz = p[2] - pivot[2];
  const c = Math.cos(lean);
  const s = Math.sin(lean);
  return [p[0], pivot[1] + dy * c + dz * s, pivot[2] - dy * s + dz * c];
}

/** Gap between the back of the chest (radius r behind the chest joint) and the backrest (m; positive = not touching). */
export function backrestGap(chest: Vec3, radius: number, backrest: Backrest): number {
  return chest[2] - radius - backrestZ(backrest, chest[1]);
}

/** A lean split between the pelvis and the spine (rad; the pelvis share is 0 without hips). */
export function splitLean(lean: number, withPelvis: boolean): { pelvis: number; spine: number } {
  if (!withPelvis) return { pelvis: 0, spine: lean };
  const spine = Math.min(lean * (1 - PELVIS_SHARE), MAX_SPINE_EXTENSION);
  return { pelvis: lean - spine, spine };
}

/** Where the chest goes for a lean: the spine bends about `pivot`, the pelvis (when `hips` is given) about the hips. */
export function leanChest(chest: Vec3, pivot: Vec3, lean: number, hips?: Vec3): Vec3 {
  const { pelvis, spine } = splitLean(lean, hips !== undefined);
  // Turning about the hips after the spine bend equals bending about the pivot the hips' turn moved.
  const bent = leanPoint(chest, pivot, spine);
  return hips ? leanPoint(bent, hips, pelvis) : bent;
}

/**
 * The backrest contact angle: the extra lean that brings the back of the chest onto the backrest, `give` m into it (a
 * soft back cushion), by bisection.
 */
export function backrestContactLean(pivot: Vec3, chest: Vec3, radius: number, backrest: Backrest, hips?: Vec3, give = 0): number | null {
  const gapAt = (lean: number): number => backrestGap(leanChest(chest, pivot, lean, hips), radius, backrest) + give;
  let lo = -MAX_FORWARD;
  let hi = MAX_LEAN_BACK;
  const g0 = gapAt(0);
  if (Math.abs(g0) < 1e-4) return 0;
  // Leaning back closes a positive gap; a negative gap (into the backrest) needs a forward lean.
  if (gapAt(hi) > 0) return null; // out of reach
  if (gapAt(lo) < 0) return lo;
  for (let i = 0; i < 28; i++) {
    const mid = (lo + hi) / 2;
    if (gapAt(mid) > 0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export interface BackInput {
  pivot: Vec3;
  chest: Vec3;
  /** Radius of the chest proxy (the back surface is this far behind the chest joint). */
  chestRadius: number;
  backrest: Backrest | null;
  /** Midpoint of the hip joints: given, the pelvis takes its share of the lean (splitLean). */
  hips?: Vec3;
  /** How far the back may press into the backrest (m; a soft back cushion's sink). Default 0. */
  give?: number;
}

export interface BackFit {
  /** Extra lean in all (rad; positive = back): `pelvis` + `spine`. */
  lean: number;
  /** The pelvis's share, about the hip axis (0 without hips). */
  pelvis: number;
  /** The spine's share, split over the spine by SPINE_SHARES. */
  spine: number;
  /** True when the back rests on the backrest. */
  touching: boolean;
}

/** The back fit: lean onto the backrest when one is in reach, else keep the clip's lean within FREE_LEAN of upright. */
export function backFit(input: BackInput): BackFit {
  const fit = (lean: number, touching: boolean): BackFit => ({ lean, ...splitLean(lean, input.hips !== undefined), touching });
  if (input.backrest) {
    const lean = backrestContactLean(input.pivot, input.chest, input.chestRadius, input.backrest, input.hips, input.give);
    if (lean !== null) return fit(lean, true);
  }
  const off = torsoLean(input.pivot, input.chest) + UPRIGHT;
  const excess = off > FREE_LEAN ? off - FREE_LEAN : off < -FREE_LEAN ? off + FREE_LEAN : 0;
  return fit(Math.min(MAX_LEAN_BACK, Math.max(-MAX_FORWARD, -excess)), false);
}
