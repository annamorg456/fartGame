/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type AssetEntry, manifestSchema } from '../assets/manifest.ts';
import { setMaterialOverride } from '../document/commands/materials.ts';
import { addEntity } from '../document/commands/entities.ts';
import { loadRoom, removeRoom, setRoomSurfaces } from '../document/commands/room.ts';
import { createEmptyDocument, createProp } from '../document/factory.ts';
import { sceneDocSchema } from '../document/schema.ts';
import { createDocStore } from '../document/store.ts';
import type { PropEntity } from '../document/types.ts';
import { createRoomProps, roomInstanceFromAsset } from './layout.ts';
import { hiddenWalls, isCeilingHidden, isWallHidden, type WallPlane, wallOfPoint } from './wallVisibility.ts';

const manifest = manifestSchema.parse(JSON.parse(readFileSync(join(process.cwd(), 'public', 'assets', 'manifest.json'), 'utf8')));
const byId = new Map(manifest.assets.map((a) => [a.id, a]));
const living = byId.get('room.living') as AssetEntry;

function counter(prefix: string): () => string {
  let n = 0;
  return () => `${prefix}${++n}`;
}

describe('generated manifest', () => {
  it('parses with the runtime schema and resolves every reference', () => {
    expect(living.room).toBeDefined();
    for (const item of living.room?.layout ?? []) expect(byId.has(item.assetId), item.assetId).toBe(true);
    for (const asset of manifest.assets) {
      for (const slot of asset.materials ?? []) if (slot.texture) expect(byId.get(slot.texture)?.type).toBe('texture');
      if (asset.license.spdx.startsWith('CC-BY')) expect(asset.license.author).toBeTruthy();
    }
    expect(manifest.assets.filter((a) => a.texture?.kind === 'floor')).toHaveLength(11);
    expect(manifest.assets.filter((a) => a.texture?.kind === 'wall')).toHaveLength(7);
    expect(manifest.assets.filter((a) => a.texture?.kind === 'wallpaper')).toHaveLength(4);
    expect(manifest.assets.filter((a) => a.texture?.kind === 'fabric')).toHaveLength(3);
  });
});

describe('wall visibility', () => {
  const north: WallPlane = { side: 'north', normal: [0, 0, -1], point: [-2.5, 0, -2.1] };
  const east: WallPlane = { side: 'east', normal: [1, 0, 0], point: [2.5, 0, -2.1] };

  it('hides a wall only when the camera is beyond it on the outside', () => {
    expect(isWallHidden(north, [0, 1.6, -5])).toBe(true);
    expect(isWallHidden(north, [0, 1.6, 0])).toBe(false);
    expect(isWallHidden(north, [0, 1.6, 5])).toBe(false);
    expect(hiddenWalls([north, east], [6, 3, -6])).toEqual(new Set(['north', 'east']));
    expect(hiddenWalls([north, east], [0, 1.5, 0]).size).toBe(0);
  });

  it('finds the wall a wall-mounted item hangs on (it hides with that wall)', () => {
    expect(wallOfPoint([north, east], [0, 1.6, -2.098])).toBe('north');
    expect(wallOfPoint([north, east], [2.49, 1.4, 0])).toBe('east');
    expect(wallOfPoint([north, east], [0, 1.6, -1.5])).toBeNull();
    expect(wallOfPoint([north, east], [0, 1.6, -2.3])).toBeNull();
  });

  it('hides the ceiling from above or when forced', () => {
    expect(isCeilingHidden(2.7, [0, 3, 0])).toBe(true);
    expect(isCeilingHidden(2.7, [0, 1.6, 0])).toBe(false);
    expect(isCeilingHidden(2.7, [0, 1.6, 0], true)).toBe(true);
  });
});

describe('room layout', () => {
  it('creates one room-owned prop per installed layout item', () => {
    const { props, missing } = createRoomProps(living, (id) => byId.get(id), counter('p'));
    expect(missing).toHaveLength(0);
    expect(props).toHaveLength(living.room?.layout.length ?? -1);
    expect(props.every((p) => p.roomOwned && p.parentId === null)).toBe(true);
    expect(props.map((p) => p.name)).toContain('Couch');
  });

  it('skips pieces that are not installed', () => {
    const { props, missing } = createRoomProps(living, (id) => (id.startsWith('prop.') ? undefined : byId.get(id)), counter('p'));
    expect(missing.length).toBeGreaterThan(0);
    expect(props.length + missing.length).toBe(living.room?.layout.length);
  });
});

describe('room commands', () => {
  function setup() {
    const docs = createDocStore(createEmptyDocument('Test', '2026-01-01T00:00:00.000Z'));
    docs.dispatch(addEntity, { entity: createProp('mine', 'prop.side_table_01', 'My table') });
    const doc = () => docs.store.getState().doc;
    const load = (prefix: string) => {
      const { props } = createRoomProps(living, (id) => byId.get(id), counter(prefix));
      docs.dispatch(loadRoom, { room: roomInstanceFromAsset(living), props, name: living.name });
    };
    return { docs, doc, load };
  }

  it('loads a room as one undo step, replacing only room-owned props', () => {
    const { docs, doc, load } = setup();
    load('a');
    const count = living.room?.layout.length ?? 0;
    expect(doc().room?.assetId).toBe('room.living');
    expect(doc().order).toHaveLength(count + 1);
    expect(doc().order.at(-1)).toBe('mine');
    load('b');
    expect(doc().order).toHaveLength(count + 1);
    expect(doc().entities.a1).toBeUndefined();
    expect((doc().entities.b1 as PropEntity | undefined)?.roomOwned).toBe(true);
    expect(sceneDocSchema.safeParse(doc()).success).toBe(true);
    docs.undo();
    expect(doc().entities.a1).toBeDefined();
    docs.undo();
    expect(doc().room).toBeNull();
    expect(doc().order).toEqual(['mine']);
  });

  it('changes surfaces and removes the room with its furniture', () => {
    const { docs, doc, load } = setup();
    load('a');
    docs.dispatch(setRoomSurfaces, { floor: { materialId: 'texture.floor_tiles' } });
    docs.dispatch(setRoomSurfaces, { walls: { wallpaperId: 'texture.wallpaper_dots', wallpaperColor: '#aabbcc' } });
    expect(doc().room?.surfaces.floor.materialId).toBe('texture.floor_tiles');
    expect(doc().room?.surfaces.walls.wallpaperId).toBe('texture.wallpaper_dots');
    docs.dispatch(setRoomSurfaces, { floor: { color: '#ffeedd' } });
    docs.dispatch(setRoomSurfaces, { floor: { color: undefined } });
    expect(doc().room?.surfaces.floor.color).toBeUndefined();
    docs.undo();
    expect(doc().room?.surfaces.floor.color).toBe('#ffeedd');
    docs.dispatch(removeRoom, {});
    expect(doc().room).toBeNull();
    expect(doc().order).toEqual(['mine']);
  });

  it('sets, merges and resets material overrides', () => {
    const { docs, doc } = setup();
    docs.dispatch(setMaterialOverride, { ids: ['mine'], slot: 'main', override: { color: '#112233' } });
    docs.dispatch(setMaterialOverride, { ids: ['mine'], slot: 'main', override: { textureId: 'texture.fabric_velvet' } });
    expect((doc().entities.mine as PropEntity | undefined)?.materials.main).toEqual({ color: '#112233', textureId: 'texture.fabric_velvet' });
    docs.dispatch(setMaterialOverride, { ids: ['mine'], slot: 'main', override: null });
    expect((doc().entities.mine as PropEntity | undefined)?.materials.main).toBeUndefined();
    docs.undo();
    expect((doc().entities.mine as PropEntity | undefined)?.materials.main?.color).toBe('#112233');
  });
});
