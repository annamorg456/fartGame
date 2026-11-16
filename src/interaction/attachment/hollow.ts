// Sit inside (SPEC §33.3, ATT2): the inner floor of a hollow object found on its real mesh. A ray goes down from above
// the target; hits within 2 cm of the top (the rim) are skipped, and the first hit below the rim with an upward normal
// is the inner floor. A broad upward surface right at the top (a lid, a closed top) means there is no opening: no inner
// floor, the caller falls back to Sit on. The pose is `crouch-inside` when the inner depth exceeds 0.35 m or the opening
// is narrower than 0.5 m, otherwise `sit`. Pure geometry over a CastRay (autoPlace.ts), world space.
import type { Bounds, CastRay } from './autoPlace.ts';

type Vec3 = [number, number, number];

/** Hits this close to the top are the rim (or a lid). */
export const RIM_SKIP = 0.02;
/** Deeper than this: crouch inside. */
export const CROUCH_DEPTH = 0.35;
/** Opening narrower than this: crouch inside. */
export const NARROW_OPENING = 0.5;
/** An upward normal has at least this vertical component (60° from vertical). */
const UPWARD = 0.5;

export interface InnerFloor {
  /** The inner floor point (world). */
  point: Vec3;
  normal: Vec3;
  /** Rim height minus inner floor height (m). */
  depth: number;
  /** The narrower inner width across the two horizontal axes, measured halfway up (m; Infinity when open). */
  opening: number;
}

export interface InnerFloorOptions {
  /** World heights from the asset's `hollow` metadata (the rim, and the floor used when the rays find nothing). */
  hollow?: { rimY: number; floorY: number } | null | undefined;
  /** The target's horizontal axes in world (default world X and Z). */
  axes?: [Vec3, Vec3] | undefined;
  /**
   * Where to look first (x, z: the clicked point, the target's origin, an opening; BOX1: an optional third value is the
   * ray's start height, for side openings under a lid); the bounding-box center is tried last.
   */
  points?: ReadonlyArray<readonly [number, number] | readonly [number, number, number]> | undefined;
  /** BOX1: false = do not try the bounding-box center (probing one opening at a time). Default true. */
  centerFallback?: boolean | undefined;
}

export function insidePose(depth: number, opening: number): 'crouch-inside' | 'sit' {
  return depth > CROUCH_DEPTH || opening < NARROW_OPENING ? 'crouch-inside' : 'sit';
}

type FloorHit = { point: Vec3; normal: Vec3 } | 'closed' | null;

/**
 * The inner floor under (x, z): 'closed' when a lid or closed top covers it, null when the ray finds nothing usable.
 * `startY` (BOX1, side openings) starts the ray inside, under the lid.
 */
export function innerFloorHit(cast: CastRay, bounds: Bounds, x: number, z: number, startY?: number): FloorHit {
  const top = bounds.max[1];
  const fromY = startY ?? top + 0.5;
  const hits = cast([x, fromY, z], [0, -1, 0], fromY - bounds.min[1] + 1);
  for (const hit of hits) {
    const up = hit.normal[1] >= UPWARD;
    if (hit.point[1] > top - RIM_SKIP) {
      if (up) return 'closed';
      continue;
    }
    if (up) return { point: hit.point, normal: hit.normal };
  }
  return null;
}

/** Inner width along a horizontal axis through `point`: two rays outward, hit distances summed (Infinity if open). */
export function widthAlong(cast: CastRay, point: Vec3, axis: Vec3, far = 20): number {
  let total = 0;
  for (const sign of [1, -1]) {
    const dir: Vec3 = [axis[0] * sign, 0, axis[2] * sign];
    const hit = cast(point, dir, far)[0];
    if (!hit) return Infinity;
    total += hit.distance;
  }
  return total;
}

/**
 * The inner floor of a hollow target, or null (closed or not hollow). Tries the given point, then the bounding-box
 * center; with `hollow` metadata and no usable hit, the metadata floor height at the center is used.
 */
export function findInnerFloor(cast: CastRay, bounds: Bounds, opts: InnerFloorOptions = {}): InnerFloor | null {
  const cx = (bounds.min[0] + bounds.max[0]) / 2;
  const cz = (bounds.min[2] + bounds.max[2]) / 2;
  const tries: Array<readonly [number, number] | readonly [number, number, number]> = [...(opts.points ?? [])];
  if (opts.centerFallback !== false) tries.push([cx, cz]);
  let found: { point: Vec3; normal: Vec3 } | null = null;
  let closed = false;
  for (const [x, z, startY] of tries) {
    const hit = innerFloorHit(cast, bounds, x, z, startY);
    if (hit === 'closed') {
      closed = true;
      continue;
    }
    if (hit) {
      found = hit;
      break;
    }
  }
  const first = opts.centerFallback === false ? tries[0] : undefined;
  const [fx, fz] = first ? [first[0], first[1]] : [cx, cz];
  if (!found && opts.hollow && !closed) found = { point: [fx, opts.hollow.floorY, fz], normal: [0, 1, 0] };
  if (!found) return null;
  const rimY = opts.hollow ? Math.max(opts.hollow.rimY, found.point[1]) : bounds.max[1];
  const depth = Math.max(0, rimY - found.point[1]);
  const mid: Vec3 = [found.point[0], found.point[1] + Math.max(0.005, depth / 2), found.point[2]];
  const [ax, az] = opts.axes ?? [[1, 0, 0], [0, 0, 1]];
  const opening = Math.min(widthAlong(cast, mid, ax), widthAlong(cast, mid, az));
  const r = (v: number): number => Math.round(v * 10000) / 10000;
  return { point: found.point, normal: found.normal, depth: r(depth), opening: Number.isFinite(opening) ? r(opening) : Infinity };
}
