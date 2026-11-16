// Floor snap rules (SPEC §11.1), pure so they are unit-tested: which surface under a dragged prop it lands on, and
// how far a multi-selection moves vertically so nothing in it sinks.

/** One hit of the downward ray: world height and the world-space normal's Y (1 = facing straight up). */
export interface SurfaceHit {
  y: number;
  normalY: number;
}

/** Surfaces steeper than ~45° (walls, chair backs, the underside of the ceiling) never carry a prop. */
export const MIN_UP_NORMAL = 0.7;
/**
 * Horizontal drags climb onto surfaces up to this far above the dragged prop's bottom (coffee tables, dining
 * tables, counters), so a vase dragged over a table lands on its top. Vertical drops only fall.
 */
export const CLIMB_M = 1.0;
/** Tolerance of a vertical drop: a prop resting on a surface (or a hair below it) stays on it. */
export const DROP_TOLERANCE_M = 0.02;

/**
 * Height the prop's bottom lands on: the highest upward-facing hit at or below `maxY`, else the ground plane (0).
 * `hits` may come in any order.
 */
export function supportHeight(hits: readonly SurfaceHit[], maxY: number): number {
  let best = -Infinity;
  for (const hit of hits) {
    if (hit.normalY >= MIN_UP_NORMAL && hit.y <= maxY + 1e-6 && hit.y > best) best = hit.y;
  }
  return Number.isFinite(best) ? best : 0;
}

/** The highest height a drag may land on: climbs during horizontal drags, only falls after vertical ones. */
export function maxSupportY(rawBottom: number, vertical: boolean): number {
  return rawBottom + (vertical ? DROP_TOLERANCE_M : CLIMB_M);
}

/**
 * One vertical offset for a whole multi-selection (each item: its bottom and the support under it): the largest
 * lift any item needs, so no item sinks into what it is over and items resting on each other stay together.
 */
export function groupLift(items: ReadonlyArray<{ bottom: number; support: number }>): number {
  if (items.length === 0) return 0;
  return Math.max(...items.map((i) => i.support - i.bottom));
}

/** Gizmo handle names of TransformControls that move along Y (an axis or a plane containing Y). */
export function isVerticalDrag(axis: string | null): boolean {
  return axis !== null && axis.includes('Y');
}
