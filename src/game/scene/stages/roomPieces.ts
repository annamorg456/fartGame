// The furniture of a room as a game document places it (W6: lenses and bodies clear of it): each piece that blocks
// walking, its floor footprint [x0, z0, x1, z1], its foot and its top (from the asset sizes). The rooms of the floor
// places. And what a lens sees of it: a piece between a lens and the bodies it frames, or close in front of it (W6: a
// bar stool under the kitchen's wide and in front of its side-on).
import type { Vec3 } from '../../../document/types.ts';
import type { SceneDoc } from '../../../document/types.ts';
import { fieldOfView } from '../../../cameras/model.ts';
import { blocksWalking, footprint } from '../../../rooms/footprint.ts';
import { kitData } from '../../../../tools/kitData.ts';
import type { FloorPlaceId } from './floorPlaces.ts';

export type Rect = [number, number, number, number];

export interface Piece {
  name: string;
  rect: Rect;
  /** Its foot (world y; a wall cabinet hangs) and its top. */
  base: number;
  top: number;
}

/** A film lens: eye, target and focal length (a 16:9 frame on the 36 mm sensor). */
export interface ViewLens {
  eye: Vec3;
  target: Vec3;
  mm: number;
}

/** The house cells of the floor places (house coordinates: data/house.ts). */
export const PLACE_ROOMS: Readonly<Record<FloorPlaceId, Rect>> = { rug: [-7.8, -0.7, -1.6, 5.3], kitchen: [-7.8, -5.3, -0.3, -0.82] };

export const insideRect = (r: Rect, x: number, z: number, margin = 0): boolean => x > r[0] - margin && x < r[2] + margin && z > r[1] - margin && z < r[3] + margin;

export function roomPieces(doc: SceneDoc, cell: string): Piece[] {
  const assets = new Map(kitData().assets.map((a) => [a.id, a]));
  const out: Piece[] = [];
  for (const id of doc.order) {
    const e = doc.entities[id];
    if (e?.kind !== 'prop' || e.cellId !== cell || !e.visible) continue;
    const a = assets.get(e.assetId);
    const size = a?.dimensions as Vec3 | undefined;
    if (!a || !size) continue;
    const item = { position: e.transform.position, size, scale: e.transform.scale };
    if (!blocksWalking(item, a.tags ?? [])) continue;
    const rect = footprint({ ...item, yawDeg: e.transform.rotationDeg[1], wallMounted: (a.tags ?? []).includes('wall') }) as Rect;
    out.push({ name: e.name, rect, base: e.transform.position[1], top: e.transform.position[1] + size[1] * Math.abs(e.transform.scale[1]) });
  }
  return out;
}

/** Where the segment from `a` to `b` first enters a piece's box (0…1 along it; 0 when `a` is inside), or null. */
export function segmentHit(a: Vec3, b: Vec3, f: Piece): number | null {
  const lo = [f.rect[0], f.base, f.rect[1]];
  const hi = [f.rect[2], f.top, f.rect[3]];
  let t0 = 0;
  let t1 = 1;
  for (let k = 0; k < 3; k++) {
    const d = b[k]! - a[k]!;
    if (Math.abs(d) < 1e-9) {
      if (a[k]! < lo[k]! || a[k]! > hi[k]!) return null;
      continue;
    }
    let u = (lo[k]! - a[k]!) / d;
    let v = (hi[k]! - a[k]!) / d;
    if (u > v) [u, v] = [v, u];
    t0 = Math.max(t0, u);
    t1 = Math.min(t1, v);
    if (t0 > t1) return null;
  }
  return t0;
}

/** The lens's frame axes (world up, as the film look-at): right, up, forward. */
function axes(l: ViewLens): [Vec3, Vec3, Vec3] {
  const f = norm([l.target[0] - l.eye[0], l.target[1] - l.eye[1], l.target[2] - l.eye[2]]);
  const r = norm([-f[2], 0, f[0]]);
  const u: Vec3 = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  return [r, u, f];
}

const norm = (v: Vec3): Vec3 => {
  const n = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / n, v[1] / n, v[2] / n];
};

/** Whether a point is inside the lens's 16:9 frame (`margin`: a share of the half-angles; 1 = the frame's edge). */
export function inLensFrame(l: ViewLens, pt: Vec3, margin = 1): boolean {
  const [r, u, f] = axes(l);
  const d: Vec3 = [pt[0] - l.eye[0], pt[1] - l.eye[1], pt[2] - l.eye[2]];
  const z = d[0] * f[0] + d[1] * f[1] + d[2] * f[2];
  if (z <= 0.01) return false;
  const fov = fieldOfView(l.mm, 16 / 9);
  const tx = Math.tan((fov.horizontal * Math.PI) / 360) * margin;
  const ty = Math.tan((fov.vertical * Math.PI) / 360) * margin;
  return Math.abs((d[0] * r[0] + d[1] * r[1] + d[2] * r[2]) / z) <= tx && Math.abs((d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / z) <= ty;
}

/**
 * What of the room is in a lens's way: each subject point in its frame that a piece hides (the piece between the lens
 * and it), and each piece within `near` metres of the lens somewhere in its frame (a grid of rays over the frame).
 */
export function inTheWay(l: ViewLens, pieces: readonly Piece[], subjects: ReadonlyArray<{ name: string; at: Vec3 }>, near = 1.0): string[] {
  const out: string[] = [];
  for (const s of subjects) {
    if (!inLensFrame(l, s.at)) continue;
    const len = Math.hypot(s.at[0] - l.eye[0], s.at[1] - l.eye[1], s.at[2] - l.eye[2]);
    for (const f of pieces) {
      const t = segmentHit(l.eye, s.at, f);
      if (t !== null && t * len < len - 0.05) out.push(`${f.name} hides ${s.name}`);
    }
  }
  const [r, u, f] = axes(l);
  const fov = fieldOfView(l.mm, 16 / 9);
  const tx = Math.tan((fov.horizontal * Math.PI) / 360);
  const ty = Math.tan((fov.vertical * Math.PI) / 360);
  const close = new Set<string>();
  for (let i = -4; i <= 4; i++) {
    for (let j = -3; j <= 3; j++) {
      const x = (i / 4) * tx;
      const y = (j / 3) * ty;
      const d = norm([f[0] + x * r[0] + y * u[0], f[1] + x * r[1] + y * u[1], f[2] + x * r[2] + y * u[2]]);
      const end: Vec3 = [l.eye[0] + d[0] * near, l.eye[1] + d[1] * near, l.eye[2] + d[2] * near];
      for (const p of pieces) if (segmentHit(l.eye, end, p) !== null) close.add(p.name);
    }
  }
  for (const name of close) out.push(`${name} close in front`);
  return out;
}
