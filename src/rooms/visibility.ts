// Which rooms of a house can be seen, and the order the rooms load in (HOUSE3, SPEC §47.4), pure. A cell is drawn
// when its bounds meet the camera frustum and, with the camera inside the house, it is reachable from the camera's
// cell through openings whose rectangles are in view: a conservative portal test (whatever a ray from the camera can
// reach passes through in-view openings, so nothing visible is ever culled; a room seen through no opening in view
// is). From outside the house (the cutaway, §47.3) the frustum alone decides. Windows show the window views, never
// another room (the house is a rectangle), so only interior openings are portals. Also: the cells an entity touches,
// the stream order of the rooms and the bounds of a set of cells (the sun's shadow fit). No three.js, no React.
import type { RoomInfo } from '../assets/manifest.ts';
import { adjacency, type CellInfo, OUTSIDE, rectDistance, roomCells } from './cells.ts';
import { isCameraInHouse } from './wallVisibility.ts';

type Vec3 = [number, number, number];

/** A frustum plane (three.js Plane): points p with normal·p + constant ≥ 0 are inside. Normals are unit length. */
export interface FrustumPlane {
  normal: readonly [number, number, number];
  constant: number;
}

export interface Box {
  min: Vec3;
  max: Vec3;
}

/** The walls around a cell count as part of it (an interior half-wall is 0.06 m, an outer wall 0.2 m), plus slack. */
export const CELL_MARGIN = 0.25;
/** Cells this close to the camera on the floor plan hold the camera (a doorway or a wall counts for both sides). */
export const START_MARGIN = 0.35;
/** Below the floor (the slab) and above the ceiling (its thickness). */
const FLOOR_MARGIN = 0.15;
const CEILING_MARGIN = 0.15;
/** Openings are tested a little larger than their hole (frames, rounding). */
const PORTAL_MARGIN = 0.05;

export interface Portal {
  id: string;
  a: string;
  b: string;
  box: Box;
}

/** A house prepared for the visibility test (built once per room asset). */
export interface HouseModel {
  cells: readonly CellInfo[];
  /** Each cell's box, walls included. */
  boxes: ReadonlyMap<string, Box>;
  /** Interior openings (the front door leads outside and is no portal). */
  portals: readonly Portal[];
  /** Neighbours through openings ('outside' left out). */
  links: ReadonlyMap<string, readonly string[]>;
}

type HouseLike = Pick<RoomInfo, 'size' | 'cells' | 'openings'>;

/** The model of a house, or null for a single room (one implicit cell: nothing to cull). */
export function houseModel(room: HouseLike | null | undefined): HouseModel | null {
  if (!room?.cells || room.cells.length < 2) return null;
  const cells = roomCells(room);
  const boxes = new Map<string, Box>(cells.map((c) => [c.id, cellBox(c)]));
  const portals: Portal[] = [];
  for (const o of room.openings ?? []) {
    const [a, b] = o.between;
    if (a === OUTSIDE || b === OUTSIDE) continue;
    const [x0, z0, x1, z1] = o.rect;
    const m = PORTAL_MARGIN;
    portals.push({ id: o.id, a, b, box: { min: [x0 - m, -m, z0 - m], max: [x1 + m, o.height + m, z1 + m] } });
  }
  const links = adjacency(cells, portals.map((p) => ({ between: [p.a, p.b] as [string, string] })));
  return { cells, boxes, portals, links };
}

/** A cell's box: its floor rectangle with the walls around it, from under the floor to over the ceiling. */
export function cellBox(cell: Pick<CellInfo, 'rect' | 'height'>): Box {
  const [x0, z0, x1, z1] = cell.rect;
  const m = CELL_MARGIN;
  return { min: [x0 - m, -FLOOR_MARGIN, z0 - m], max: [x1 + m, cell.height + CEILING_MARGIN, z1 + m] };
}

/** True when the box is not entirely outside one of the planes (conservative: may keep a box just outside a corner). */
export function boxInFrustum(planes: readonly FrustumPlane[], box: Box): boolean {
  for (const { normal: n, constant } of planes) {
    const x = n[0] >= 0 ? box.max[0] : box.min[0];
    const y = n[1] >= 0 ? box.max[1] : box.min[1];
    const z = n[2] >= 0 ? box.max[2] : box.min[2];
    if (n[0] * x + n[1] * y + n[2] * z + constant < 0) return false;
  }
  return true;
}

/**
 * The cells drawn for a camera at `camera` with the frustum `planes` (ids in cell order). Inside the house: the
 * camera's cells, then breadth first through every portal in view to cells in view. Outside: every cell in view.
 */
export function visibleCells(model: HouseModel, camera: readonly [number, number, number], planes: readonly FrustumPlane[]): string[] {
  const inView = (id: string): boolean => {
    const box = model.boxes.get(id);
    return box !== undefined && boxInFrustum(planes, box);
  };
  const position: Vec3 = [camera[0], camera[1], camera[2]];
  if (!isCameraInHouse(model.cells, position)) return model.cells.filter((c) => inView(c.id)).map((c) => c.id);
  const seen = new Set<string>();
  const queue: string[] = [];
  for (const cell of model.cells) {
    if (rectDistance(cell.rect, camera[0], camera[2]) > START_MARGIN || !inView(cell.id)) continue;
    seen.add(cell.id);
    queue.push(cell.id);
  }
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i] as string;
    for (const portal of model.portals) {
      const other = portal.a === id ? portal.b : portal.b === id ? portal.a : null;
      if (other === null || seen.has(other) || !boxInFrustum(planes, portal.box) || !inView(other)) continue;
      seen.add(other);
      queue.push(other);
    }
  }
  return model.cells.filter((c) => seen.has(c.id)).map((c) => c.id);
}

/**
 * The cells a floor-plan footprint [x0, z0, x1, z1] overlaps (walls included). Empty outside the house: such an
 * entity is never culled.
 */
export function cellsTouching(model: HouseModel, footprint: readonly [number, number, number, number]): string[] {
  const out: string[] = [];
  for (const cell of model.cells) {
    const box = model.boxes.get(cell.id);
    if (!box) continue;
    if (footprint[2] < box.min[0] || footprint[0] > box.max[0] || footprint[3] < box.min[2] || footprint[1] > box.max[2]) continue;
    out.push(cell.id);
  }
  return out;
}

/**
 * The order the remaining rooms load in (SPEC §47.4: in view, adjacent, the rest): by the number of openings between
 * a cell and the nearest cell in view (0 = in view), cells no opening reaches last, ties in cell order. `done` cells
 * are left out.
 */
export function streamOrder(model: HouseModel, visible: Iterable<string>, done: ReadonlySet<string>): string[] {
  const distance = new Map<string, number>();
  const queue: string[] = [];
  for (const id of visible) {
    if (!model.boxes.has(id) || distance.has(id)) continue;
    distance.set(id, 0);
    queue.push(id);
  }
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i] as string;
    const d = distance.get(id) ?? 0;
    for (const next of model.links.get(id) ?? []) {
      if (distance.has(next) || !model.boxes.has(next)) continue;
      distance.set(next, d + 1);
      queue.push(next);
    }
  }
  const index = new Map(model.cells.map((c, i) => [c.id, i]));
  return model.cells
    .map((c) => c.id)
    .filter((id) => !done.has(id))
    .sort((a, b) => (distance.get(a) ?? Infinity) - (distance.get(b) ?? Infinity) || (index.get(a) ?? 0) - (index.get(b) ?? 0));
}

/** The box around a set of cells (walls included), or null for none. */
export function cellsBounds(model: HouseModel, ids: Iterable<string>): Box | null {
  let out: Box | null = null;
  for (const id of ids) {
    const box = model.boxes.get(id);
    if (!box) continue;
    if (!out) out = { min: [...box.min], max: [...box.max] };
    else {
      for (let k = 0; k < 3; k++) {
        out.min[k] = Math.min(out.min[k] as number, box.min[k] as number);
        out.max[k] = Math.max(out.max[k] as number, box.max[k] as number);
      }
    }
  }
  return out;
}

/**
 * The frustum planes of a symmetric perspective camera at `position` looking at `target` (+Y up), for a camera pose
 * that is not on screen yet (a "Go to" or a template's view; tests).
 */
export function perspectivePlanes(
  position: readonly [number, number, number], target: readonly [number, number, number], fovDeg: number, aspect: number, near: number,
  far: number,
): FrustumPlane[] {
  const f = normalize([target[0] - position[0], target[1] - position[1], target[2] - position[2]]);
  const r = normalize(Math.abs(f[1]) > 0.999 ? [1, 0, 0] : cross(f, [0, 1, 0]));
  const u = cross(r, f);
  const tanV = Math.tan((fovDeg * Math.PI) / 360);
  const tanH = tanV * aspect;
  const through = (n: Vec3): FrustumPlane => {
    const unit = normalize(n);
    return { normal: unit, constant: -dot(unit, position) };
  };
  return [
    { normal: f, constant: -dot(f, position) - near },
    { normal: [-f[0], -f[1], -f[2]], constant: dot(f, position) + far },
    through(add(r, scale(f, tanH))),
    through(add(scale(r, -1), scale(f, tanH))),
    through(add(u, scale(f, tanV))),
    through(add(scale(u, -1), scale(f, tanV))),
  ];
}

const dot = (a: readonly number[], b: readonly number[]): number => (a[0] ?? 0) * (b[0] ?? 0) + (a[1] ?? 0) * (b[1] ?? 0) + (a[2] ?? 0) * (b[2] ?? 0);
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function normalize(a: Vec3): Vec3 {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}
