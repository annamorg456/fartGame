// Where the tutorial puts its floor marker (docs/work/W2-tutorial.md step 2): a few metres ahead of him along the
// camera, on ground he can walk to in a straight line, clear of her; if the way ahead is blocked, the same at growing
// angles to either side. Pure (the nav grid behind an interface).
import type { Point } from './nav.ts';

export interface WalkGrid {
  walkable(x: number, z: number): boolean;
  clearLine(a: Point, b: Point): boolean;
}

/** Keep this far from the people to avoid (m). */
export const MARKER_CLEAR = 1.3;
/** The angles tried, in order (radians off the camera's facing). */
const TURNS = [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2, 1.6, -1.6, 2.2, -2.2, 2.8, -2.8];

/** The marker's spot `dist` m (or three quarters of it) from `from` along `yaw` (0 faces +Z), or null when none fits. */
export function markerSpot(from: Point, yaw: number, grid: WalkGrid, avoid: readonly Point[], dist = 2.6): Point | null {
  for (const d of [dist, dist * 0.75]) {
    for (const t of TURNS) {
      const a = yaw + t;
      const p = { x: from.x + Math.sin(a) * d, z: from.z + Math.cos(a) * d };
      if (!grid.walkable(p.x, p.z) || !grid.clearLine(from, p)) continue;
      if (avoid.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < MARKER_CLEAR)) continue;
      return p;
    }
  }
  return null;
}
