/// <reference types="node" />
// HOUSE1 (SPEC §47): cells, openings, adjacency, house wall hiding, per-room surfaces and the house in the manifest.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type AssetEntry, manifestSchema, type WallSide } from '../assets/manifest.ts';
import { loadRoom, setRoomSurfaces } from '../document/commands/room.ts';
import { createEmptyDocument } from '../document/factory.ts';
import { sceneDocSchema } from '../document/schema.ts';
import { createDocStore } from '../document/store.ts';
import {
  adjacency, type CellInfo, cellAt, cellBounds, cellIdAt, EYE_HEIGHT, goToPose, houseRect, isHouse, isOuterSide,
  openingPoint, openingRect, OUTSIDE, reachableCells, roomCells, sharedWall, SINGLE_CELL_ID, validateHouse,
} from './cells.ts';
import { createRoomProps, propCellId, roomInstanceFromAsset } from './layout.ts';
import { windowPlanes } from './lighting/resolve.ts';
import { surfacesForCell } from './surfaces.ts';
import { isCameraInHouse, isHouseCeilingHidden, isHouseWallHidden } from './wallVisibility.ts';

const manifest = manifestSchema.parse(JSON.parse(readFileSync(join(process.cwd(), 'public', 'assets', 'manifest.json'), 'utf8')));
const byId = new Map(manifest.assets.map((a) => [a.id, a]));
const house = byId.get('room.house') as AssetEntry;
const info = house.room;
if (!info) throw new Error('room.house is missing');
const cells = roomCells(info);
const openings = info.openings ?? [];

function counter(prefix: string): () => string {
  let n = 0;
  return () => `${prefix}${++n}`;
}

// A small two-room layout: a and b share a 0.12 m wall at x = 2 (a's east side), c sits apart.
const a: CellInfo = { id: 'a', name: 'A', rect: [0, 0, 2, 3], height: 2.7 };
const b: CellInfo = { id: 'b', name: 'B', rect: [2.12, 1, 5, 4], height: 2.7 };
const c: CellInfo = { id: 'c', name: 'C', rect: [10, 10, 12, 12], height: 2.7 };

describe('cells', () => {
  it('finds the cell of a point, also inside a wall within the margin', () => {
    expect(cellAt([a, b], 1, 1)?.id).toBe('a');
    expect(cellAt([a, b], 3, 2)?.id).toBe('b');
    expect(cellAt([a, b], 2.05, 2)).toBeNull();
    expect(cellAt([a, b], 2.05, 2, 0.1)?.id).toBe('a');
    expect(cellAt([a, b], 2.08, 2, 0.1)?.id).toBe('b');
    expect(cellAt([a, b], 8, 8, 0.5)).toBeNull();
    expect(cellBounds(a)).toEqual({ min: [0, 0, 0], max: [2, 2.7, 3] });
  });

  it('finds shared walls with their overlap and gap', () => {
    const wall = sharedWall(a, b);
    expect(wall?.side).toBe('east');
    expect(wall?.from).toBeCloseTo(1);
    expect(wall?.to).toBeCloseTo(3);
    expect(wall?.gap).toBeCloseTo(0.12);
    expect(sharedWall(b, a)?.side).toBe('west');
    expect(sharedWall(a, c)).toBeNull();
  });

  it('validates openings on shared walls and outer walls', () => {
    const door = { id: 'ab', between: ['a', 'b'] as [string, string], wall: 'east' as WallSide, center: 2, width: 0.9 };
    expect(validateHouse([a, b], [door])).toEqual([]);
    expect(validateHouse([a, b], [{ ...door, center: 0.8 }])).toHaveLength(1);
    expect(validateHouse([a, b], [{ ...door, wall: 'north' }])).toHaveLength(1);
    expect(validateHouse([a, b], [{ id: 'front', between: ['a', OUTSIDE], wall: 'west', center: 1.5, width: 1 }])).toEqual([]);
    expect(validateHouse([a, b], [{ id: 'bad', between: ['a', OUTSIDE], wall: 'east', center: 1.5, width: 1 }])).toHaveLength(1);
    expect(validateHouse([a, { ...b, rect: [1, 1, 5, 4] }], [])).toHaveLength(1);
  });

  it('builds adjacency through openings', () => {
    const links = adjacency([a, b, c], [{ between: ['a', 'b'] }, { between: ['a', OUTSIDE] }]);
    expect(links.get('a')).toEqual(['b', OUTSIDE]);
    expect(links.get('b')).toEqual(['a']);
    expect(links.get('c')).toEqual([]);
    expect(reachableCells('b', links).sort()).toEqual(['a', 'b']);
  });

  it('gives an opening footprint through the wall', () => {
    expect(openingRect(a, 'east', 2, 0.9, 0.12)).toEqual([2, 1.55, 2.12, 2.45]);
    expect(openingRect(a, 'north', 1, 0.9, 0.2)).toEqual([0.55, -0.2, 1.45, 0]);
  });

  it('treats a single room as one implicit cell', () => {
    const living = byId.get('room.living')?.room;
    if (!living) throw new Error('room.living is missing');
    expect(isHouse(living)).toBe(false);
    const single = roomCells(living);
    expect(single).toHaveLength(1);
    expect(single[0]?.id).toBe(SINGLE_CELL_ID);
    expect(single[0]?.rect).toEqual([-2.5, -2.1, 2.5, 2.1]);
  });

  it('puts the Go to view inside the room at eye height, looking across it from the entry', () => {
    const pose = goToPose(a, [2, 2]);
    expect(pose.position[1]).toBe(EYE_HEIGHT);
    expect(cellAt([a], pose.position[0], pose.position[2])?.id).toBe('a');
    expect(pose.position[0]).toBeGreaterThan(1);
    expect(pose.target[0]).toBeLessThan(1);
  });
});

describe('the house (room.house)', () => {
  it('is a house of seven rooms with a corridor, all valid and reachable from the front door', () => {
    expect(isHouse(info)).toBe(true);
    expect(cells.map((cell) => cell.id).sort()).toEqual(['bathroom', 'bedroom', 'corridor', 'entrance', 'gameroom', 'kitchen', 'living']);
    expect(validateHouse(cells, openings)).toEqual([]);
    const links = adjacency(cells, openings);
    expect(links.get('entrance')).toContain(OUTSIDE);
    expect(reachableCells('entrance', links).sort()).toEqual(cells.map((cell) => cell.id).sort());
    // The corridor reaches every room but the kitchen's open side (the living room's archway joins them too).
    for (const id of ['living', 'kitchen', 'bathroom', 'gameroom', 'bedroom', 'entrance']) expect(links.get('corridor')).toContain(id);
    expect(links.get('living')).toContain('kitchen');
  });

  it('has about 16 × 11 m outside, a 1.4 m corridor and door frames of 0.9 × 2.1 m', () => {
    const outline = houseRect(cells);
    expect(outline[2] - outline[0] + 2 * info.wallThickness).toBeCloseTo(16);
    expect(outline[3] - outline[1] + 2 * info.wallThickness).toBeCloseTo(11);
    const corridor = cells.find((cell) => cell.id === 'corridor');
    expect(corridor && corridor.rect[3] - corridor.rect[1]).toBeCloseTo(1.4);
    for (const o of openings.filter((o) => o.door && !o.between.includes(OUTSIDE))) {
      expect(o.width).toBeCloseTo(0.9);
      expect(o.height).toBeCloseTo(2.1);
    }
  });

  it('puts every window on an outer wall and gives each a light plane facing into its room', () => {
    for (const win of info.windows ?? []) {
      const cell = cells.find((x) => x.id === win.cell);
      expect(cell && isOuterSide(cells, cell, win.wall), `${win.cell} ${win.wall}`).toBe(true);
    }
    const planes = windowPlanes(info);
    expect(planes).toHaveLength(info.windows?.length ?? -1);
    for (const plane of planes) expect(cellIdAt(cells, plane.lookAt, 0)).not.toBeNull();
  });

  it('gives every layout piece its room, and props follow their position', () => {
    const { props } = createRoomProps(house, (id) => byId.get(id), counter('h'));
    expect(props.length).toBeGreaterThan(30);
    expect(props.every((p) => typeof p.cellId === 'string')).toBe(true);
    expect(props.filter((p) => p.assetId === 'furniture.ceiling_light').map((p) => p.cellId).sort())
      .toEqual(['bathroom', 'bedroom', 'corridor', 'corridor', 'entrance', 'gameroom', 'kitchen', 'living']);
    const couch = props.find((p) => p.name === 'Couch');
    expect(couch?.cellId).toBe('living');
    expect(propCellId(info, { cellId: 'living', transform: { position: [1.4, 0, -3], rotationDeg: [0, 0, 0], scale: [1, 1, 1] } })).toBe('bathroom');
    expect(propCellId(info, { cellId: 'living', transform: { position: [40, 0, 0], rotationDeg: [0, 0, 0], scale: [1, 1, 1] } })).toBe('living');
    expect(propCellId(byId.get('room.living')?.room, { transform: { position: [0, 0, 0], rotationDeg: [0, 0, 0], scale: [1, 1, 1] } })).toBeNull();
  });

  it('hides only outer walls from outside, nothing from inside', () => {
    const southWall = { normal: [0, 0, 1] as [number, number, number], point: [0, 0, 5.3] as [number, number, number], outer: true };
    const inner = { normal: [0, 0, 1] as [number, number, number], point: [0, 0, 0.7] as [number, number, number], outer: false };
    const outside: [number, number, number] = [2, 4, 14];
    expect(isCameraInHouse(cells, outside)).toBe(false);
    expect(isHouseWallHidden(southWall, outside, false)).toBe(true);
    expect(isHouseWallHidden(inner, outside, false)).toBe(false);
    const inLiving: [number, number, number] = [-4, 1.6, 2];
    expect(isCameraInHouse(cells, inLiving)).toBe(true);
    expect(isHouseWallHidden(southWall, inLiving, true)).toBe(false);
    expect(isHouseWallHidden(inner, [0, 1.6, 3], true)).toBe(false);
    // Inside a doorway (in the wall between two rooms) still counts as inside.
    expect(isCameraInHouse(cells, [-1.54, 1.6, 0])).toBe(true);
    // Above the roof is outside: the ceilings hide.
    expect(isCameraInHouse(cells, [0, 6, 0])).toBe(false);
    expect(isHouseCeilingHidden(2.7, [0, 6, 0], false)).toBe(true);
    expect(isHouseCeilingHidden(2.7, inLiving, true)).toBe(false);
    expect(isHouseCeilingHidden(2.7, inLiving, true, true)).toBe(true);
  });

  it('starts Go to from the door each room is entered through', () => {
    for (const cell of cells) {
      const entry = openings.find((o) => o.between.includes(cell.id) && !o.between.includes(OUTSIDE));
      const pose = goToPose(cell, entry ? openingPoint(cell, entry) : undefined);
      expect(cellAt([cell], pose.position[0], pose.position[2])?.id, cell.id).toBe(cell.id);
    }
  });
});

describe('per-room surfaces', () => {
  it('loads the house with its rooms\' default surfaces and keeps single rooms as they were', () => {
    const instance = roomInstanceFromAsset(house);
    expect(instance.cellSurfaces?.kitchen?.floor?.materialId).toBe('texture.floor_tiles');
    expect(instance.cellSurfaces?.bedroom?.floor?.materialId).toBe('texture.floor_carpet');
    expect(instance.cellSurfaces?.living?.floor?.materialId).toBe('texture.floor_oak');
    expect(surfacesForCell(instance, 'kitchen').walls.wallpaperId).toBe('texture.wall_subway_tiles');
    expect(surfacesForCell(instance, 'living').walls).toEqual(instance.surfaces.walls);
    expect(surfacesForCell(instance, null)).toEqual(instance.surfaces);
    const living = byId.get('room.living') as AssetEntry;
    expect(roomInstanceFromAsset(living).cellSurfaces).toBeUndefined();
    expect(living.room?.window).toBeDefined();
    expect(living.room?.cells).toBeUndefined();
  });

  it('changes one room on its own (one undo step) and resets it to the house default', () => {
    const docs = createDocStore(createEmptyDocument('Test', '2026-01-01T00:00:00.000Z'));
    const doc = () => docs.store.getState().doc;
    const { props } = createRoomProps(house, (id) => byId.get(id), counter('h'));
    docs.dispatch(loadRoom, { room: roomInstanceFromAsset(house), props, name: house.name });
    docs.dispatch(setRoomSurfaces, { cellId: 'gameroom', floor: { materialId: 'texture.floor_checkerboard' } });
    docs.dispatch(setRoomSurfaces, { cellId: 'corridor', walls: { paint: '#c98a6b' }, wallSide: 'north' });
    const room = doc().room;
    if (!room) throw new Error('no room');
    expect(surfacesForCell(room, 'gameroom').floor.materialId).toBe('texture.floor_checkerboard');
    expect(surfacesForCell(room, 'gameroom').walls.paint).toBe('#b5c1a6');
    expect(surfacesForCell(room, 'bedroom').floor.materialId).toBe('texture.floor_carpet');
    expect(surfacesForCell(room, 'corridor').walls.overrides?.north?.paint).toBe('#c98a6b');
    expect(room.surfaces.walls.overrides).toBeUndefined();
    expect(sceneDocSchema.safeParse(doc()).success).toBe(true);
    docs.undo();
    expect(doc().room?.cellSurfaces?.corridor?.walls).toBeUndefined();
    docs.dispatch(setRoomSurfaces, { cellId: 'gameroom', resetCell: true });
    expect(doc().room?.cellSurfaces?.gameroom).toBeUndefined();
    expect(doc().room?.cellSurfaces?.kitchen).toBeDefined();
  });
});
