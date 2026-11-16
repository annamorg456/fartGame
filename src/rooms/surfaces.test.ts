// SCN1 (SPEC §37.1): per-wall finishes (accent wall) and the wall-finish helpers.
import { describe, expect, it } from 'vitest';
import { setRoomSurfaces } from '../document/commands/room.ts';
import { createEmptyDocument } from '../document/factory.ts';
import { sceneDocSchema } from '../document/schema.ts';
import { createDocStore } from '../document/store.ts';
import type { RoomSurfaces } from '../document/types.ts';
import { clampWallAlbedo, isWallSide, MAX_WALL_ALBEDO, wallFinishFor, wallFinishKey } from './surfaces.ts';

function roomDoc() {
  const doc = createEmptyDocument('Test', '2026-01-01T00:00:00.000Z');
  doc.room = {
    assetId: 'room.empty_medium',
    surfaces: {
      floor: { materialId: 'texture.floor_concrete' },
      walls: { paint: '#e9e2d6', wallpaperId: 'texture.wall_plaster', wallpaperColor: '#e4ded3' },
    },
    hideCeiling: false,
  };
  const docs = createDocStore(doc);
  const walls = (): RoomSurfaces['walls'] => {
    const room = docs.store.getState().doc.room;
    if (!room) throw new Error('no room');
    return room.surfaces.walls;
  };
  return { docs, walls };
}

describe('accent wall', () => {
  it('gives one wall its own finish, starting from the shared one', () => {
    const { docs, walls } = roomDoc();
    docs.dispatch(setRoomSurfaces, { walls: { wallpaperId: 'texture.wall_brick_red' }, wallSide: 'north' });
    expect(wallFinishFor(walls(), 'north')).toEqual({ paint: '#e9e2d6', wallpaperId: 'texture.wall_brick_red', wallpaperColor: '#e4ded3' });
    expect(wallFinishFor(walls(), 'east').wallpaperId).toBe('texture.wall_plaster');
    expect(Object.keys(walls().overrides ?? {})).toEqual(['north']);
    expect(sceneDocSchema.safeParse(docs.store.getState().doc).success).toBe(true);
  });

  it('keeps the accent wall when the shared finish changes, and resets it in one undoable step', () => {
    const { docs, walls } = roomDoc();
    docs.dispatch(setRoomSurfaces, { walls: { wallpaperId: 'texture.wall_brick_red' }, wallSide: 'north' });
    docs.dispatch(setRoomSurfaces, { walls: { wallpaperId: null, paint: '#b5c1a6' } });
    expect(wallFinishFor(walls(), 'west')).toEqual({ paint: '#b5c1a6', wallpaperId: null, wallpaperColor: '#e4ded3' });
    expect(wallFinishFor(walls(), 'north').wallpaperId).toBe('texture.wall_brick_red');
    docs.dispatch(setRoomSurfaces, { resetWall: 'north' });
    expect(walls().overrides).toBeUndefined();
    expect(wallFinishFor(walls(), 'north').paint).toBe('#b5c1a6');
    docs.undo();
    expect(wallFinishFor(walls(), 'north').wallpaperId).toBe('texture.wall_brick_red');
  });

  it('round-trips the overrides through the document schema', () => {
    const { docs } = roomDoc();
    docs.dispatch(setRoomSurfaces, { walls: { paint: '#4a4d52', wallpaperId: null }, wallSide: 'west' });
    const parsed = sceneDocSchema.parse(JSON.parse(JSON.stringify(docs.store.getState().doc)));
    expect(parsed.room?.surfaces.walls.overrides?.west).toEqual({ paint: '#4a4d52', wallpaperId: null, wallpaperColor: '#e4ded3' });
  });
});

describe('wall finish helpers', () => {
  it('keys finishes by what they show', () => {
    expect(wallFinishKey({ paint: '#111111', wallpaperId: null, wallpaperColor: '#222222' })).toBe('paint|#111111');
    expect(wallFinishKey({ paint: '#111111', wallpaperId: 'texture.wall_stone', wallpaperColor: '#222222' })).toBe('texture.wall_stone|#222222');
    expect(isWallSide('north')).toBe(true);
    expect(isWallSide('ceiling')).toBe(false);
  });

  it('caps wall colors at the §34.1 albedo', () => {
    expect(clampWallAlbedo('#ffffff')).not.toBe('#ffffff');
    expect(clampWallAlbedo('#4a4d52')).toBe('#4a4d52');
    expect(MAX_WALL_ALBEDO).toBe(0.88);
  });
});
