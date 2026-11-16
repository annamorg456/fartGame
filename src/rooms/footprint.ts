// HOUSE2 (SPEC §47.5): floor footprints of furnished pieces and the clear walking strip through each doorway, so a
// house layout can be checked (every piece inside its room, a 0.9 m path through every opening). Pure; no document
// imports (the pipeline can use it too).
import type { OpeningInfo, Rect } from './cells.ts';

type Vec3 = [number, number, number];

/** The clear path through a doorway: 0.9 m wide, 0.9 m deep on each side of the wall. */
export const CLEAR_PATH = 0.9;

/** Pieces that never block walking: flat on the floor, hung high on a wall, or on the ceiling. */
export const FLAT_HEIGHT = 0.03;
export const HEAD_CLEARANCE = 1.2;

export interface FootprintItem {
  position: Vec3;
  /** Yaw in degrees (rotation about +Y; 0 = the piece's front faces +Z). */
  yawDeg: number;
  scale?: Vec3;
  /** Asset dimensions (bounding box size, meters). */
  size: Vec3;
  /**
   * Wall-mounted pieces (asset tag `wall`) have their origin on the wall plane at the back, so they stand in front of
   * it (local z from 0 to the depth); every other piece is centered on its origin.
   */
  wallMounted?: boolean;
}

/** Axis-aligned floor rectangle [x0, z0, x1, z1] covered by the piece. */
export function footprint(item: FootprintItem): Rect {
  const [sx, , sz] = item.scale ?? [1, 1, 1];
  const w = item.size[0] * Math.abs(sx);
  const d = item.size[2] * Math.abs(sz);
  const local: Array<[number, number]> = item.wallMounted
    ? [[-w / 2, 0], [w / 2, 0], [w / 2, d], [-w / 2, d]]
    : [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
  const a = (item.yawDeg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const [x, z] of local) {
    // three.js rotation about +Y: x' = x cos + z sin, z' = -x sin + z cos.
    const wx = item.position[0] + x * c + z * s;
    const wz = item.position[2] - x * s + z * c;
    x0 = Math.min(x0, wx); x1 = Math.max(x1, wx);
    z0 = Math.min(z0, wz); z1 = Math.max(z1, wz);
  }
  return [x0, z0, x1, z1];
}

/** True when a piece takes floor space a person walks through (rugs, ceiling lights and high wall pieces do not). */
export function blocksWalking(item: Pick<FootprintItem, 'position' | 'size' | 'scale'>, tags: readonly string[]): boolean {
  if (tags.includes('rug') || tags.includes('ceiling')) return false;
  const height = item.size[1] * Math.abs(item.scale?.[1] ?? 1);
  if (height < FLAT_HEIGHT && item.position[1] < FLAT_HEIGHT) return false;
  return item.position[1] < HEAD_CLEARANCE;
}

/**
 * The clear strip through an opening: `width` wide around the opening's center (never wider than the opening) and
 * `depth` beyond the wall on each side (the outside of a front door included).
 */
export function clearStrip(opening: Pick<OpeningInfo, 'wall' | 'center' | 'width' | 'rect'>, width = CLEAR_PATH, depth = CLEAR_PATH): Rect {
  const half = Math.min(width, opening.width) / 2;
  const [x0, z0, x1, z1] = opening.rect;
  if (opening.wall === 'north' || opening.wall === 'south') return [opening.center - half, z0 - depth, opening.center + half, z1 + depth];
  return [x0 - depth, opening.center - half, x1 + depth, opening.center + half];
}

/** Overlap of two rectangles (touching edges within `eps` do not count). */
export function rectsOverlap(a: Rect, b: Rect, eps = 0.005): boolean {
  return a[0] < b[2] - eps && b[0] < a[2] - eps && a[1] < b[3] - eps && b[1] < a[3] - eps;
}

/** True when `inner` lies inside `outer` grown by `margin`. */
export function rectInside(inner: Rect, outer: Rect, margin = 0): boolean {
  return inner[0] >= outer[0] - margin && inner[1] >= outer[1] - margin && inner[2] <= outer[2] + margin && inner[3] <= outer[3] + margin;
}
