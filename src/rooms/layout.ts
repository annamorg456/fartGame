// Turning a room asset into document data (pure): the room instance with its default surfaces, and one
// room-owned prop per layout item. Ids come from the caller so this stays deterministic and testable.
// HOUSE1 (SPEC §47.2): a house's rooms bring their own default surfaces (`cellSurfaces`) and every layout piece its
// room (`cellId`, from the config or from its position).
import type { AssetEntry, LayoutItem } from '../assets/manifest.ts';
import type { Id, PropEntity, RoomInstance, RoomSurfaces, Vec3 } from '../document/types.ts';
import { cellIdAt, isHouse, roomCells } from './cells.ts';

export function roomInstanceFromAsset(entry: AssetEntry): RoomInstance {
  if (!entry.room) throw new Error(`${entry.id} is not a room`);
  const { floor, walls } = entry.room.surfaces;
  const instance: RoomInstance = {
    assetId: entry.id,
    surfaces: { floor: { ...floor }, walls: { ...walls } },
    hideCeiling: false,
  };
  const cellSurfaces: Record<string, Partial<RoomSurfaces>> = {};
  for (const cell of entry.room.cells ?? []) {
    const own = cell.surfaces;
    if (!own?.floor && !own?.walls) continue;
    cellSurfaces[cell.id] = {
      ...(own.floor ? { floor: { ...own.floor } } : {}),
      ...(own.walls ? { walls: { ...own.walls } } : {}),
    };
  }
  if (Object.keys(cellSurfaces).length > 0) instance.cellSurfaces = cellSurfaces;
  return instance;
}

export interface RoomProps {
  props: PropEntity[];
  /** Layout items whose asset is not installed (skipped). */
  missing: LayoutItem[];
}

export function createRoomProps(entry: AssetEntry, lookup: (id: string) => AssetEntry | undefined, newId: () => Id): RoomProps {
  const props: PropEntity[] = [];
  const missing: LayoutItem[] = [];
  const cells = entry.room && isHouse(entry.room) ? roomCells(entry.room) : null;
  for (const item of entry.room?.layout ?? []) {
    if (!lookup(item.assetId)) {
      missing.push(item);
      continue;
    }
    const position = [...item.position] as Vec3;
    const cellId = cells ? (item.cellId ?? cellIdAt(cells, position)) : null;
    props.push({
      kind: 'prop',
      id: newId(),
      name: item.name,
      assetId: item.assetId,
      transform: { position, rotationDeg: [...item.rotationDeg] as Vec3, scale: [...item.scale] as Vec3 },
      parentId: null,
      visible: true,
      locked: false,
      roomOwned: true,
      materials: {},
      ...(cellId ? { cellId } : {}),
    });
  }
  return { props, missing };
}

/**
 * The room of the house a prop is in (HOUSE1): where its position is (so a prop moved to another room follows),
 * else its stored `cellId` (a prop outside every room). Null for single rooms.
 */
export function propCellId(room: AssetEntry['room'] | undefined, prop: Pick<PropEntity, 'cellId' | 'transform'>): string | null {
  if (!room || !isHouse(room)) return null;
  return cellIdAt(roomCells(room), prop.transform.position) ?? prop.cellId ?? null;
}
