// Where a girl walks in from before a session (E3A; positions/walkIn.ts): from where her feet are in the position's setup
// (her stand spot: in front of her seat; beside him when her feet straddle him) out to open floor on the walking grid,
// in front of her first (she comes toward him with her back to the lens), then round to the sides, a walk of 1.5 m or
// shorter. Pure.

export interface Spot {
  x: number;
  z: number;
}

export interface Walkable {
  walkable(x: number, z: number): boolean;
  nearestWalkable(x: number, z: number, max?: number): Spot | null;
}

export interface WalkPlan {
  /** Where she stands for her line, and where she turns round to sit. */
  from: Spot;
  stand: Spot;
  /** Her facing at the stand spot (rad): the way she sits. */
  facing: number;
}

/** How far apart her feet are when they are either side of him (m). */
const STRADDLE = 0.42;
/** Beside him: this far outside her near foot. */
const BESIDE = 0.22;
const LENGTHS = [1.5, 1.25, 1, 0.8];
const TURNS = [0, 25, -25, 50, -50, 75, -75, 100, -100, 130, -130];
/** The last bit to the stand spot may be off the grid (it keeps a body's radius off the furniture she sits on). */
const OFF_GRID = 0.4;

/** Her stand spot from her feet in the setup (world, floor) and her facing. */
export function standSpot(l: Spot, r: Spot, facing: number): Spot {
  const mid = { x: (l.x + r.x) / 2, z: (l.z + r.z) / 2 };
  if (Math.hypot(l.x - r.x, l.z - r.z) < STRADDLE) return mid;
  // Either side of him: beside, off her left foot.
  const left = { x: Math.cos(facing), z: -Math.sin(facing) };
  return { x: l.x + left.x * BESIDE, z: l.z + left.z * BESIDE };
}

export function planWalk(nav: Walkable | null, stand: Spot, facing: number): WalkPlan {
  if (!nav) return { from: stand, stand, facing };
  for (const turn of TURNS) {
    const a = facing + (turn * Math.PI) / 180;
    const d = { x: Math.sin(a), z: Math.cos(a) };
    for (const len of LENGTHS) {
      let clear = true;
      for (let s = OFF_GRID; s <= len + 1e-6 && clear; s += 0.1) clear = nav.walkable(stand.x + d.x * s, stand.z + d.z * s);
      if (clear) return { from: { x: stand.x + d.x * len, z: stand.z + d.z * len }, stand, facing };
    }
  }
  const near = nav.nearestWalkable(stand.x, stand.z, 1.2);
  return { from: near ?? stand, stand, facing };
}
