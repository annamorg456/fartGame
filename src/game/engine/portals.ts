// Which rooms of the house the free-roam camera can see (W1: with two storeys the house is too many draw calls when a
// view looks across it; docs/EFFICIENCY_PLAN.md §5: 150): the room the lens is in, then every room seen through an
// opening of it (a doorway, an archway, the stairwell), through the part of the screen that opening covers, and so on.
// Screen rectangles only (conservative: an opening partly behind the lens counts as the whole screen). No React.
import { type Matrix4, Vector3, Vector4 } from 'three';
import type { Rect } from '../core/nav.ts';

export interface Portal {
  a: string;
  b: string;
  /** Its corners in the world (4 for a doorway; 8 for the stairwell: the hole at both heights). */
  corners: Vector3[];
}

export interface PortalRoom {
  id: string;
  rect: readonly [number, number, number, number];
  /** Its storey's floor height. */
  y: number;
  level: number;
}

/** How high a doorway's portal reaches (the archways are 2.3 m, the doors 2.1 m). */
const OPENING_HEIGHT = 2.3;
/** How far from an opening (m) a room's rect may be to be on one of its sides (the walls are 0.12 to 0.2 m thick). */
const NEAR = 0.2;

const touches = (r: readonly number[], o: Rect, pad: number): boolean =>
  r[0]! - pad < o[2] && o[0] < r[2]! + pad && r[1]! - pad < o[3] && o[1] < r[3]! + pad;

/** The portals of a storey's openings (the walking grid's: [x0, z0, x1, z1] across the wall), each between two rooms. */
export function openingPortals(rooms: readonly PortalRoom[], openings: ReadonlyArray<{ wall: string; rect: Rect }>, level: number): Portal[] {
  const out: Portal[] = [];
  for (const o of openings) {
    const sides = rooms.filter((r) => r.level === level && touches(r.rect, o.rect, NEAR));
    if (sides.length !== 2) continue;
    const y0 = sides[0]!.y;
    const y1 = y0 + OPENING_HEIGHT;
    const [x0, z0, x1, z1] = o.rect;
    const corners = o.wall === 'north' || o.wall === 'south'
      ? [[x0, y0, (z0 + z1) / 2], [x1, y0, (z0 + z1) / 2], [x1, y1, (z0 + z1) / 2], [x0, y1, (z0 + z1) / 2]]
      : [[(x0 + x1) / 2, y0, z0], [(x0 + x1) / 2, y0, z1], [(x0 + x1) / 2, y1, z1], [(x0 + x1) / 2, y1, z0]];
    out.push({ a: sides[0]!.id, b: sides[1]!.id, corners: corners.map(([x, y, z]) => new Vector3(x, y, z)) });
  }
  return out;
}

/** A hole between two storeys (the stairwell): its rect at the ceiling below and at the floor above. */
export function holePortal(a: string, b: string, rect: readonly number[], bottom: number, top: number): Portal {
  const [x0, z0, x1, z1] = rect as [number, number, number, number];
  const corners: Vector3[] = [];
  for (const y of [bottom, top]) for (const [x, z] of [[x0, z0], [x1, z0], [x1, z1], [x0, z1]] as const) corners.push(new Vector3(x, y, z));
  return { a, b, corners };
}

type Screen = [number, number, number, number];
const FULL: Screen = [-1, -1, 1, 1];
const clip = new Vector4();

/** A portal's screen rectangle (NDC), the whole screen when part of it is behind the lens, null when all of it is. */
function project(p: Portal, viewProj: Matrix4): Screen | null {
  let behind = 0;
  const r: Screen = [Infinity, Infinity, -Infinity, -Infinity];
  for (const c of p.corners) {
    clip.set(c.x, c.y, c.z, 1).applyMatrix4(viewProj);
    if (clip.w < 0.05) {
      behind++;
      continue;
    }
    const x = clip.x / clip.w;
    const y = clip.y / clip.w;
    r[0] = Math.min(r[0], x);
    r[1] = Math.min(r[1], y);
    r[2] = Math.max(r[2], x);
    r[3] = Math.max(r[3], y);
  }
  if (behind === p.corners.length) return null;
  return behind ? [...FULL] : r;
}

/**
 * The rooms seen from `start` (the room the lens is in) through the portals, among `allowed` (the storey shown), with
 * `viewProj` the camera's projection x view matrix. At most `depth` openings deep.
 */
export function visibleRooms(start: string, portals: readonly Portal[], viewProj: Matrix4, allowed: ReadonlySet<string>, depth = 6): Set<string> {
  const seen = new Set<string>([start]);
  const stack: Array<{ room: string; rect: Screen; path: ReadonlySet<string> }> = [{ room: start, rect: [...FULL], path: new Set([start]) }];
  while (stack.length) {
    const { room, rect, path } = stack.pop()!;
    if (path.size > depth) continue;
    for (const p of portals) {
      const next = p.a === room ? p.b : p.b === room ? p.a : null;
      if (!next || !allowed.has(next) || path.has(next)) continue;
      const r = project(p, viewProj);
      if (!r) continue;
      const cut: Screen = [Math.max(r[0], rect[0]), Math.max(r[1], rect[1]), Math.min(r[2], rect[2]), Math.min(r[3], rect[3])];
      if (cut[0] >= cut[2] || cut[1] >= cut[3]) continue;
      seen.add(next);
      stack.push({ room: next, rect: cut, path: new Set([...path, next]) });
    }
  }
  return seen;
}
