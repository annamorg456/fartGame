// The stairs between the two floors (W1, docs/work/W1-upstairs.md): nobody walks them. Near an end of the stairs on
// his floor, facing it, E means "Go upstairs" or "Go downstairs"; the scene fades out, puts him at the other end facing
// into that floor and fades in. Here the pure part: which end E would use from where he stands. No three.js, no React.

export interface StairEnd {
  /** The floor this end is on (0 ground, 1 upper). */
  level: 0 | 1;
  /** The point he must be near and roughly facing (house coordinates). */
  target: { x: number; z: number };
  /** How near (m, on the floor). */
  reach: number;
  /** The prompt's words ("Go upstairs"). */
  label: string;
  /** Where he arrives: the other floor, the spot and his facing (degrees, 0 faces +Z). */
  to: { level: 0 | 1; x: number; z: number; yaw: number };
}

/** The widest angle between his facing and the end for E to mean the stairs (walking past them shows nothing). */
export const STAIR_FACING = (75 * Math.PI) / 180;
/** Closer than this, any facing will do. */
export const STAIR_CLOSE = 0.35;

/**
 * The end of the stairs E would use from here: on his floor, within its reach, the target within STAIR_FACING of
 * where he faces (`yaw` in radians: 0 faces +Z, π/2 faces +X). The nearest, weighted by the angle, when two qualify.
 */
export function stairEndAt(ends: readonly StairEnd[], level: 0 | 1, p: { x: number; z: number; yaw: number }): StairEnd | null {
  let best: StairEnd | null = null;
  let bestScore = Infinity;
  for (const end of ends) {
    if (end.level !== level) continue;
    const dx = end.target.x - p.x;
    const dz = end.target.z - p.z;
    const d = Math.hypot(dx, dz);
    if (d > end.reach) continue;
    let angle = 0;
    if (d > 1e-6) {
      const cos = (Math.sin(p.yaw) * dx + Math.cos(p.yaw) * dz) / d;
      angle = Math.acos(Math.max(-1, Math.min(1, cos)));
    }
    if (d > STAIR_CLOSE && angle > STAIR_FACING) continue;
    const score = d * (1 + angle / (Math.PI / 2));
    if (score < bestScore) {
      best = end;
      bestScore = score;
    }
  }
  return best;
}
