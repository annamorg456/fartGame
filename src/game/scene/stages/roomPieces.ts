// The furniture of a room as a game document places it (W6: lenses and bodies clear of it): each piece that blocks
// walking, its floor footprint [x0, z0, x1, z1] and its top (from the asset sizes). The rooms of the floor places.
import type { SceneDoc, Vec3 } from '../../../document/types.ts';
import { blocksWalking, footprint } from '../../../rooms/footprint.ts';
import { kitData } from '../../../../tools/kitData.ts';
import type { FloorPlaceId } from './floorPlaces.ts';

export type Rect = [number, number, number, number];

/** The house cells of the floor places (house coordinates: data/house.ts). */
export const PLACE_ROOMS: Readonly<Record<FloorPlaceId, Rect>> = { rug: [-7.8, -0.7, -1.6, 5.3], kitchen: [-7.8, -5.3, -0.3, -0.82] };

export const insideRect = (r: Rect, x: number, z: number, margin = 0): boolean => x > r[0] - margin && x < r[2] + margin && z > r[1] - margin && z < r[3] + margin;

export function roomPieces(doc: SceneDoc, cell: string): Array<{ name: string; rect: Rect; top: number }> {
  const assets = new Map(kitData().assets.map((a) => [a.id, a]));
  const out: Array<{ name: string; rect: Rect; top: number }> = [];
  for (const id of doc.order) {
    const e = doc.entities[id];
    if (e?.kind !== 'prop' || e.cellId !== cell || !e.visible) continue;
    const a = assets.get(e.assetId);
    const size = a?.dimensions as Vec3 | undefined;
    if (!a || !size) continue;
    const item = { position: e.transform.position, size, scale: e.transform.scale };
    if (!blocksWalking(item, a.tags ?? [])) continue;
    const rect = footprint({ ...item, yawDeg: e.transform.rotationDeg[1], wallMounted: (a.tags ?? []).includes('wall') }) as Rect;
    out.push({ name: e.name, rect, top: e.transform.position[1] + size[1] * Math.abs(e.transform.scale[1]) });
  }
  return out;
}
