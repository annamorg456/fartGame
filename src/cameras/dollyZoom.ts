// Dolly zoom (SPEC §25.4, C2): the "keep subject size" constraint. While it is active the focal length is computed
// every frame from the depth of the subject in front of the camera, so the subject keeps its size in frame exactly
// (a subject's image height is proportional to focal / depth), while the background warps. Pure: no React.
import { clampFocal, FOCAL_RANGE } from './model.ts';
import type { Id } from '../document/types.ts';

export interface DollyZoomConstraint {
  targetId: Id;
  bone?: string;
  /** Scene seconds the constraint is active (the move's range). Outside it the focal keys hold. */
  start: number;
  end: number;
  /** Focal length (mm) and subject depth (m) at the start: their ratio is kept. */
  refFocalMm: number;
  refDepth: number;
}

/** The focal length that keeps a subject at `depth` the same size as `refDepth` did at `refFocalMm` (clamped). */
export function dollyZoomFocal(refFocalMm: number, refDepth: number, depth: number): number {
  if (!(refDepth > 1e-6) || !(depth > 1e-6)) return clampFocal(refFocalMm);
  return clampFocal((refFocalMm * depth) / refDepth);
}

/** True when the constraint drives the focal length at scene time `t`. */
export const dollyZoomActive = (c: DollyZoomConstraint | undefined, t: number): c is DollyZoomConstraint =>
  !!c && t >= c.start - 1e-9 && t <= c.end + 1e-9;

/**
 * The depth range a dolly zoom may reach from `refDepth` without leaving the focal range (where the subject would
 * start to change size): [min, max] meters.
 */
export function dollyZoomDepthRange(refFocalMm: number, refDepth: number): [number, number] {
  const f = Math.max(refFocalMm, 1e-3);
  return [Math.max(0.2, (refDepth * FOCAL_RANGE[0]) / f), (refDepth * FOCAL_RANGE[1]) / f];
}

/** Image height (relative units) of a subject of height `h` at `depth` through `focalMm`: what the constraint keeps. */
export const projectedSize = (h: number, depth: number, focalMm: number): number => (h * focalMm) / Math.max(depth, 1e-6);
