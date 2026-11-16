// Rooms of a house (HOUSE1, SPEC §47.1–§47.2), pure: a house room asset lists cells (one per room: a floor rectangle,
// its ceiling height) and openings (door frames and archways in the walls between cells, or to the outside). A single
// room is one implicit cell. Here: the cell of a point, cell bounds, the walls two cells share, adjacency through
// openings, the house outline and the "Go to" view of a room. No three.js, no React.
import type { RoomCellInfo, RoomInfo, RoomOpeningInfo, WallSide } from '../assets/manifest.ts';

/** Meters, room coordinates (same as the document's Vec3; kept local so the pipeline can use this module). */
type Vec3 = [number, number, number];

/** [x0, z0, x1, z1], meters, room coordinates. */
export type Rect = [number, number, number, number];

/** The id of a single room's implicit cell. */
export const SINGLE_CELL_ID = 'room';
/** The far side of an opening in an outer wall (the front door). */
export const OUTSIDE = 'outside';
/** Eye height of "Go to" (SPEC §47.3). */
export const EYE_HEIGHT = 1.6;
/** Interior walls are at most this thick: cells farther apart do not share a wall. */
export const MAX_SHARED_GAP = 0.3;

export type CellInfo = RoomCellInfo;
export type OpeningInfo = RoomOpeningInfo;

type RoomLike = Pick<RoomInfo, 'size' | 'cells'>;

/** True for house assets (cells listed). */
export function isHouse(room: Pick<RoomInfo, 'cells'> | null | undefined): boolean {
  return (room?.cells?.length ?? 0) > 0;
}

/** The cells of a room asset: a house's rooms, or one implicit cell covering a single room. */
export function roomCells(room: RoomLike): CellInfo[] {
  if (room.cells && room.cells.length > 0) return room.cells;
  const { width, depth, height } = room.size;
  return [{ id: SINGLE_CELL_ID, name: 'Room', rect: [-width / 2, -depth / 2, width / 2, depth / 2], height }];
}

export function rectWidth(r: Rect): number {
  return r[2] - r[0];
}
export function rectDepth(r: Rect): number {
  return r[3] - r[1];
}

export function cellCenter(cell: Pick<CellInfo, 'rect'>, y = 0): Vec3 {
  return [(cell.rect[0] + cell.rect[2]) / 2, y, (cell.rect[1] + cell.rect[3]) / 2];
}

/** Box of a cell from the floor to its ceiling (interior faces). */
export function cellBounds(cell: Pick<CellInfo, 'rect' | 'height'>): { min: Vec3; max: Vec3 } {
  const [x0, z0, x1, z1] = cell.rect;
  return { min: [x0, 0, z0], max: [x1, cell.height, z1] };
}

function inRect(r: Rect, x: number, z: number, margin: number): boolean {
  return x >= r[0] - margin && x <= r[2] + margin && z >= r[1] - margin && z <= r[3] + margin;
}

/** Distance from (x, z) to a rectangle (0 inside). */
export function rectDistance(r: Rect, x: number, z: number): number {
  const dx = Math.max(r[0] - x, 0, x - r[2]);
  const dz = Math.max(r[1] - z, 0, z - r[3]);
  return Math.hypot(dx, dz);
}

/**
 * The cell containing (x, z): exact containment first, then the nearest cell within `margin` (a point inside a wall
 * between two rooms belongs to the nearer one; ties go to the first in the list). Null outside.
 */
export function cellAt(cells: readonly CellInfo[], x: number, z: number, margin = 0): CellInfo | null {
  for (const cell of cells) if (inRect(cell.rect, x, z, 0)) return cell;
  if (margin <= 0) return null;
  let best: CellInfo | null = null;
  let bestDistance = Infinity;
  for (const cell of cells) {
    const d = rectDistance(cell.rect, x, z);
    if (d <= margin && d < bestDistance) {
      best = cell;
      bestDistance = d;
    }
  }
  return best;
}

/** The id of the cell a point is in (null outside every cell, margin as in `cellAt`). */
export function cellIdAt(cells: readonly CellInfo[], position: Vec3, margin = 0.2): string | null {
  return cellAt(cells, position[0], position[2], margin)?.id ?? null;
}

/** The rectangle around every cell (interior faces of the outer walls). */
export function houseRect(cells: readonly CellInfo[]): Rect {
  const r: Rect = [Infinity, Infinity, -Infinity, -Infinity];
  for (const c of cells) {
    r[0] = Math.min(r[0], c.rect[0]);
    r[1] = Math.min(r[1], c.rect[1]);
    r[2] = Math.max(r[2], c.rect[2]);
    r[3] = Math.max(r[3], c.rect[3]);
  }
  return r;
}

export const OPPOSITE: Readonly<Record<WallSide, WallSide>> = { north: 'south', south: 'north', east: 'west', west: 'east' };

/** Coordinate of a cell side's interior plane (z for north/south, x for east/west). */
export function sideLine(rect: Rect, side: WallSide): number {
  switch (side) {
    case 'north': return rect[1];
    case 'south': return rect[3];
    case 'west': return rect[0];
    case 'east': return rect[2];
  }
}

/** The extent of a side along its wall: [x0, x1] on north/south walls, [z0, z1] on east/west walls. */
export function sideSpan(rect: Rect, side: WallSide): [number, number] {
  return side === 'north' || side === 'south' ? [rect[0], rect[2]] : [rect[1], rect[3]];
}

export interface SharedWall {
  /** Side of the first cell. */
  side: WallSide;
  /** Overlap along the wall (x on north/south walls, z on east/west walls). */
  from: number;
  to: number;
  /** Wall thickness between the two interior planes. */
  gap: number;
}

/** The wall two cells share (their facing sides within MAX_SHARED_GAP, overlapping along the wall), or null. */
export function sharedWall(a: Pick<CellInfo, 'rect'>, b: Pick<CellInfo, 'rect'>, maxGap = MAX_SHARED_GAP): SharedWall | null {
  for (const side of ['north', 'south', 'east', 'west'] as const) {
    const mine = sideLine(a.rect, side);
    const theirs = sideLine(b.rect, OPPOSITE[side]);
    const gap = side === 'north' || side === 'west' ? mine - theirs : theirs - mine;
    if (gap < -1e-6 || gap > maxGap) continue;
    const [a0, a1] = sideSpan(a.rect, side);
    const [b0, b1] = sideSpan(b.rect, side);
    const from = Math.max(a0, b0);
    const to = Math.min(a1, b1);
    if (to - from > 1e-6) return { side, from, to, gap };
  }
  return null;
}

/** True when a cell side lies on the house outline (an outer wall). */
export function isOuterSide(cells: readonly CellInfo[], cell: Pick<CellInfo, 'rect'>, side: WallSide): boolean {
  const house = houseRect(cells);
  return Math.abs(sideLine(cell.rect, side) - sideLine(house, side)) < 1e-6;
}

/** Interval of an opening along its wall. */
export function openingSpan(opening: Pick<OpeningInfo, 'center' | 'width'>): [number, number] {
  return [opening.center - opening.width / 2, opening.center + opening.width / 2];
}

/**
 * The footprint of an opening through the wall: from the first cell's interior plane through `thickness` (the
 * whole gap to the other cell for interior walls, the outer wall thickness for 'outside').
 */
export function openingRect(cell: Pick<CellInfo, 'rect'>, side: WallSide, center: number, width: number, thickness: number): Rect {
  const line = sideLine(cell.rect, side);
  const [s0, s1] = [center - width / 2, center + width / 2];
  switch (side) {
    case 'north': return [s0, line - thickness, s1, line];
    case 'south': return [s0, line, s1, line + thickness];
    case 'west': return [line - thickness, s0, line, s1];
    case 'east': return [line, s0, line + thickness, s1];
  }
}

/** Neighbors of every cell through openings ('outside' included for outer doors). */
export function adjacency(cells: readonly CellInfo[], openings: readonly Pick<OpeningInfo, 'between'>[]): Map<string, string[]> {
  const out = new Map<string, string[]>(cells.map((c) => [c.id, []]));
  const link = (a: string, b: string): void => {
    const list = out.get(a);
    if (list && !list.includes(b)) list.push(b);
  };
  for (const { between: [a, b] } of openings) {
    link(a, b);
    link(b, a);
  }
  return out;
}

/** Cells reachable from `start` through openings (breadth first, `start` included; 'outside' never). */
export function reachableCells(start: string, links: ReadonlyMap<string, readonly string[]>): string[] {
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length > 0) {
    const id = queue.shift() as string;
    for (const next of links.get(id) ?? []) {
      if (next === OUTSIDE || seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return [...seen];
}

/**
 * Problems of a house layout (empty when valid): overlapping cells, openings whose cells do not share the named wall,
 * openings that leave the shared part of the wall, outer openings on inner walls.
 */
export function validateHouse(cells: readonly CellInfo[], openings: readonly Pick<OpeningInfo, 'id' | 'between' | 'wall' | 'center' | 'width'>[]): string[] {
  const errors: string[] = [];
  const byId = new Map(cells.map((c) => [c.id, c]));
  cells.forEach((a, i) => {
    if (a.rect[0] >= a.rect[2] || a.rect[1] >= a.rect[3]) errors.push(`${a.id}: empty rectangle`);
    for (const b of cells.slice(i + 1)) {
      const overlap = Math.min(a.rect[2], b.rect[2]) - Math.max(a.rect[0], b.rect[0]) > 1e-6
        && Math.min(a.rect[3], b.rect[3]) - Math.max(a.rect[1], b.rect[1]) > 1e-6;
      if (overlap) errors.push(`${a.id} overlaps ${b.id}`);
    }
  });
  for (const o of openings) {
    const a = byId.get(o.between[0]);
    if (!a) {
      errors.push(`${o.id}: unknown cell ${o.between[0]}`);
      continue;
    }
    const [s0, s1] = openingSpan(o);
    if (o.between[1] === OUTSIDE) {
      const [a0, a1] = sideSpan(a.rect, o.wall);
      if (!isOuterSide(cells, a, o.wall)) errors.push(`${o.id}: ${a.id} ${o.wall} is not an outer wall`);
      if (s0 < a0 - 1e-6 || s1 > a1 + 1e-6) errors.push(`${o.id}: leaves the ${o.wall} wall of ${a.id}`);
      continue;
    }
    const b = byId.get(o.between[1]);
    if (!b) {
      errors.push(`${o.id}: unknown cell ${o.between[1]}`);
      continue;
    }
    const shared = sharedWall(a, b);
    if (!shared || shared.side !== o.wall) errors.push(`${o.id}: ${a.id} and ${b.id} share no ${o.wall} wall`);
    else if (s0 < shared.from - 1e-6 || s1 > shared.to + 1e-6) errors.push(`${o.id}: leaves the wall ${a.id} and ${b.id} share`);
  }
  return errors;
}

/**
 * "Go to" a room (SPEC §47.3): the view stands at eye height inside the room, near the corner closest to `entry` (the
 * door the room is entered through, when known), looking across the room to the opposite corner.
 */
export function goToPose(cell: Pick<CellInfo, 'rect'>, entry?: readonly [number, number]): { position: Vec3; target: Vec3 } {
  const [x0, z0, x1, z1] = cell.rect;
  const insetX = Math.min(0.6, (x1 - x0) * 0.2);
  const insetZ = Math.min(0.6, (z1 - z0) * 0.2);
  const corners: Array<[number, number]> = [[x0 + insetX, z0 + insetZ], [x1 - insetX, z0 + insetZ], [x1 - insetX, z1 - insetZ], [x0 + insetX, z1 - insetZ]];
  const [ex, ez] = entry ?? [x1, z1];
  let index = 0;
  let best = Infinity;
  corners.forEach(([x, z], i) => {
    const d = Math.hypot(x - ex, z - ez);
    if (d < best - 1e-9) {
      best = d;
      index = i;
    }
  });
  const [px, pz] = corners[index] ?? corners[0] ?? [0, 0];
  const [tx, tz] = corners[(index + 2) % 4] ?? [0, 0];
  return { position: [px, EYE_HEIGHT, pz], target: [tx, EYE_HEIGHT - 0.35, tz] };
}

/** The point an opening is entered through (its center on the cell's interior plane), for `goToPose`. */
export function openingPoint(cell: Pick<CellInfo, 'rect' | 'id'>, opening: Pick<OpeningInfo, 'wall' | 'center' | 'between'>): [number, number] {
  const side = opening.between[0] === cell.id ? opening.wall : OPPOSITE[opening.wall];
  const line = sideLine(cell.rect, side);
  return side === 'north' || side === 'south' ? [opening.center, line] : [line, opening.center];
}
