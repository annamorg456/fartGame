// Dollhouse wall hiding (SPEC §9.2), pure math: a wall hides when the camera is beyond its interior plane on the
// outside (its outward normal faces the camera); the ceiling hides when the camera is above it.
import type { Vec3 } from '../document/types.ts';
import { cellAt, type CellInfo } from './cells.ts';

export interface WallPlane {
  side: string;
  /** Outward unit normal. */
  normal: Vec3;
  /** A point on the wall's interior plane. */
  point: Vec3;
}

export function isWallHidden(wall: WallPlane, camera: Vec3): boolean {
  const d = (camera[0] - wall.point[0]) * wall.normal[0]
    + (camera[1] - wall.point[1]) * wall.normal[1]
    + (camera[2] - wall.point[2]) * wall.normal[2];
  return d > 0;
}

export function hiddenWalls(walls: readonly WallPlane[], camera: Vec3): Set<string> {
  return new Set(walls.filter((w) => isWallHidden(w, camera)).map((w) => w.side));
}

export function isCeilingHidden(height: number, camera: Vec3, forced = false): boolean {
  return forced || camera[1] > height;
}

/**
 * The wall a wall-mounted item hangs on (its origin within `tolerance` of the interior plane, inside the room), or
 * null. Such items hide with their wall (B4: a mirror on a hidden wall must not float in front of the room).
 */
export function wallOfPoint(walls: readonly WallPlane[], point: Vec3, tolerance = 0.08): string | null {
  for (const wall of walls) {
    const d = (point[0] - wall.point[0]) * wall.normal[0]
      + (point[1] - wall.point[1]) * wall.normal[1]
      + (point[2] - wall.point[2]) * wall.normal[2];
    if (d <= 0.02 && d >= -tolerance) return wall.side;
  }
  return null;
}

/**
 * HOUSE1 (SPEC §47.3): a wall of one room of a house. `side` is unique in the house (`<cell>:<side>`), `outer` marks
 * the house's outer walls (only those hide).
 */
export interface HouseWallPlane extends WallPlane {
  cell: string;
  outer: boolean;
}

/** The camera is inside the house: within a room's floor rectangle (walls included) and between floor and ceiling. */
export function isCameraInHouse(cells: readonly CellInfo[], camera: Vec3, margin = 0.15): boolean {
  const cell = cellAt(cells, camera[0], camera[2], margin);
  return cell !== null && camera[1] > -0.05 && camera[1] < cell.height;
}

/**
 * House wall hiding (SPEC §47.3): from outside, the outer walls facing the camera hide (the §9.2 rule) and interior
 * walls stay, so the rooms read as a cutaway; with the camera inside a room nothing hides.
 */
export function isHouseWallHidden(wall: Pick<HouseWallPlane, 'normal' | 'point' | 'outer'>, camera: Vec3, inside: boolean): boolean {
  return !inside && wall.outer && isWallHidden({ side: '', normal: wall.normal, point: wall.point }, camera);
}

/** House ceilings: hidden from above (outside), or when the room's "Hide ceiling" is on. */
export function isHouseCeilingHidden(height: number, camera: Vec3, inside: boolean, forced = false): boolean {
  return forced || (!inside && camera[1] > height);
}
