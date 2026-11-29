// The house's walking grid (core/nav.ts) from the room asset (its rooms and doorways) and the document's furniture
// (src/rooms/footprint.ts: what blocks walking, its floor footprint).
import type { AssetRegistry } from '../../assets/registry.ts';
import type { SceneDoc } from '../../document/types.ts';
import { blocksWalking, footprint } from '../../rooms/footprint.ts';
import { NavGrid, type NavInput, type Opening, type Rect } from '../core/nav.ts';

/** A body's radius on the floor (m). */
export const BODY_RADIUS = 0.24;

export function houseNav(doc: SceneDoc, registry: AssetRegistry, radius = BODY_RADIUS): NavGrid | null {
  const input = houseNavInput(doc, registry, radius);
  return input ? new NavGrid(input) : null;
}

/** The grid's inputs (E1: baked into the lean runtime's pack, so it builds the same grid without the studio). */
export function houseNavInput(doc: SceneDoc, registry: AssetRegistry, radius = BODY_RADIUS): NavInput | null {
  const room = doc.room ? registry.get(doc.room.assetId)?.room : undefined;
  if (!room?.cells?.length) return null;
  const rooms: Rect[] = room.cells.map((c) => [...c.rect] as unknown as Rect);
  const openings: Opening[] = (room.openings ?? [])
    .filter((o) => o.between[1] !== 'outside' && o.rect)
    .map((o) => ({ wall: o.wall, rect: [...o.rect!] as unknown as Rect }));
  const obstacles: Rect[] = [];
  for (const id of doc.order) {
    const e = doc.entities[id];
    if (e?.kind !== 'prop' || !e.visible) continue;
    const asset = registry.get(e.assetId);
    const size = asset?.dimensions;
    if (!asset || !size) continue;
    const tags = asset.tags ?? [];
    const item = { position: e.transform.position, size, scale: e.transform.scale };
    if (!blocksWalking(item, tags)) continue;
    obstacles.push(footprint({ ...item, yawDeg: e.transform.rotationDeg[1], wallMounted: tags.includes('wall') }) as unknown as Rect);
  }
  return { rooms, openings, obstacles, radius };
}
