// The window views (W1): a storey's four backdrop planes (the room kit's, one per side of the house, each its side's
// picture) stop short of the house's corners: the east and west planes end at z ±8 while the north and south ones
// stand at z ±9.5, so a grazing look through a window near a corner (the landing's east window from the top of the
// stairs, the kitchen's west window) passed between two planes into the clear colour (a dark stripe in the window);
// and a steep look down through an upstairs window passed under them (they reach under 2 m below that floor). Each
// plane is stretched along its wall to meet its neighbours, and down and up; its picture carries on mirrored past its
// old edges (the texture's wrap). No React.
import { type BufferAttribute, type Mesh, MirroredRepeatWrapping, type Texture, Vector3 } from 'three';

export type BackdropSide = 'north' | 'south' | 'east' | 'west';

/** How far past its neighbour's plane a plane reaches (m): no crack where two meet. */
const OVERLAP = 0.5;
/** How far a plane reaches below its old bottom and above its old top (m): steep looks out of a window. */
const DOWN = 7;
const UP = 8;

type Axis = 'x' | 'y' | 'z';

const world = (mesh: Mesh): Vector3[] => {
  const pos = mesh.geometry.getAttribute('position') as BufferAttribute;
  mesh.updateWorldMatrix(true, false);
  return Array.from({ length: pos.count }, (_, i) => new Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld));
};

/** Where a plane stands across its wall: its vertices' mean x (east, west) or z (north, south). */
const standsAt = (mesh: Mesh | undefined, axis: 'x' | 'z'): number | null => {
  if (!mesh) return null;
  const v = world(mesh);
  return v.reduce((s, p) => s + p[axis], 0) / Math.max(1, v.length);
};

/** The picture past a plane's old edges: mirrored, not smeared. */
export function mirrorWrap(map: Texture | null): void {
  if (!map) return;
  map.wrapS = MirroredRepeatWrapping;
  map.wrapT = MirroredRepeatWrapping;
  map.needsUpdate = true;
}

/**
 * Stretches a plane along `axis` (its wall's direction, or up) so it spans `from`..`to` and OVERLAP more; the texture
 * coordinate that runs along that axis carries on at the same rate (a picture's scale never changes). It changes the
 * geometry's own attributes: the caller gives it a geometry no other mesh shares.
 */
export function stretchPlane(mesh: Mesh, axis: Axis, from: number, to: number): void {
  const g = mesh.geometry;
  const pos = g.getAttribute('position') as BufferAttribute;
  const uv = g.getAttribute('uv') as BufferAttribute | undefined;
  const v = world(mesh);
  const lo = Math.min(...v.map((p) => p[axis]));
  const hi = Math.max(...v.map((p) => p[axis]));
  if (hi - lo < 1e-6) return;
  const newLo = Math.min(lo, Math.min(from, to) - OVERLAP);
  const newHi = Math.max(hi, Math.max(from, to) + OVERLAP);
  // The texture coordinate along the axis: the one that changes between a vertex at lo and the vertex at hi on the
  // same edge (the nearest across the axis: never the corner diagonally opposite, where both change).
  const iLo = v.findIndex((p) => Math.abs(p[axis] - lo) < 1e-4);
  const across = (p: Vector3): Vector3 => p.clone().setComponent('xyz'.indexOf(axis), 0);
  let iHi = -1;
  v.forEach((p, i) => {
    if (Math.abs(p[axis] - hi) >= 1e-4) return;
    if (iHi < 0 || across(p).distanceTo(across(v[iLo]!)) < across(v[iHi]!).distanceTo(across(v[iLo]!))) iHi = i;
  });
  const k = uv && Math.abs(uv.getY(iHi) - uv.getY(iLo)) > Math.abs(uv.getX(iHi) - uv.getX(iLo)) ? 1 : 0;
  const uvLo = uv ? uv.getComponent(iLo, k) : 0;
  const uvHi = uv ? uv.getComponent(iHi, k) : 0;
  const toLocal = mesh.matrixWorld.clone().invert();
  v.forEach((p, i) => {
    const end = Math.abs(p[axis] - lo) < 1e-4 ? newLo : Math.abs(p[axis] - hi) < 1e-4 ? newHi : null;
    if (end === null) return;
    p[axis] = end;
    const local = p.clone().applyMatrix4(toLocal);
    pos.setXYZ(i, local.x, local.y, local.z);
    if (uv) uv.setComponent(i, k, uvLo + ((end - lo) / (hi - lo)) * (uvHi - uvLo));
  });
  pos.needsUpdate = true;
  if (uv) uv.needsUpdate = true;
  g.computeBoundingBox();
  g.computeBoundingSphere();
}

/** How far a plane spans along an axis now. */
const span = (mesh: Mesh, axis: Axis): [number, number] => {
  const v = world(mesh).map((p) => p[axis]);
  return [Math.min(...v), Math.max(...v)];
};

/**
 * Closes one storey's ring of window views: east and west reach the north and south planes, and the reverse; each
 * reaches DOWN below its bottom and UP over its top. Each plane gets its own copy of its geometry first: the bake
 * merges identical accessors, so a storey's four planes share one set of texture coordinates (stretched four times
 * over, the pictures came out as thin stripes).
 */
export function closeBackdropRing(planes: Partial<Record<BackdropSide, Mesh>>): void {
  for (const m of Object.values(planes)) m.geometry = m.geometry.clone();
  const xE = standsAt(planes.east, 'x');
  const xW = standsAt(planes.west, 'x');
  const zN = standsAt(planes.north, 'z');
  const zS = standsAt(planes.south, 'z');
  for (const side of ['east', 'west'] as const) {
    const m = planes[side];
    if (m && zN !== null && zS !== null) stretchPlane(m, 'z', zN, zS);
  }
  for (const side of ['north', 'south'] as const) {
    const m = planes[side];
    if (m && xW !== null && xE !== null) stretchPlane(m, 'x', xW, xE);
  }
  for (const m of Object.values(planes)) {
    const [bottom, top] = span(m, 'y');
    stretchPlane(m, 'y', bottom - DOWN + OVERLAP, top + UP - OVERLAP);
  }
}
