// Room commands (SPEC §9): loading a room is one compound command (shell + surfaces + its furniture as
// room-owned props), so a single undo removes all of it and restores the previous room.
import type { Command } from '../store.ts';
import { current, type Draft, isDraft } from 'immer';
import type { PropEntity, RoomInstance, RoomSurfaces, SceneDoc, WallFinish, WallSide } from '../types.ts';
import { applyPlan, type PresetLightPlan } from '../../rooms/lighting/presetsToEntities.ts';
import { entityOwner } from './entities.ts';

function removeRoomOwned(doc: Draft<SceneDoc>): void {
  // LGT1: the room's preset lights (sun, window, key) go with it; lamp lights go with their lamp.
  const doomed = new Set(Object.values(doc.entities)
    .filter((e) => (e.kind === 'prop' && e.roomOwned) || (e.kind === 'light' && e.presetOwned && !e.practical))
    .map((e) => e.id));
  // Items parented to room furniture go with it (nothing is left dangling).
  let grew = true;
  while (grew) {
    grew = false;
    for (const entity of Object.values(doc.entities)) {
      const owner = entityOwner(entity);
      if (owner && doomed.has(owner) && !doomed.has(entity.id)) {
        doomed.add(entity.id);
        grew = true;
      }
    }
  }
  for (const id of doomed) delete doc.entities[id];
  doc.order = doc.order.filter((id) => !doomed.has(id));
}

/**
 * LGT1: `lights` (planned by the caller from the room's preset, presetsToEntities.ts) are the preset and lamp lights of
 * the new room; without them the app instantiates them once the preset is loaded.
 */
export const loadRoom: Command<{ room: RoomInstance; props: PropEntity[]; name: string; lights?: PresetLightPlan }> = {
  type: 'room/load',
  label: ({ name }) => `Load ${name}`,
  apply: (doc, { room, props, lights }) => {
    removeRoomOwned(doc);
    doc.room = room;
    for (const prop of props) {
      if (doc.entities[prop.id]) throw new Error(`Entity ${prop.id} already exists`);
      doc.entities[prop.id] = prop;
    }
    // Room furniture leads the Outliner, in layout order.
    doc.order = [...props.map((p) => p.id), ...doc.order];
    if (lights) applyPlan(doc, lights);
    doc.lighting.presetLights = lights !== undefined;
  },
};

export const removeRoom: Command<Record<string, never>> = {
  type: 'room/remove',
  label: () => 'Remove room',
  apply: (doc) => {
    removeRoomOwned(doc);
    doc.room = null;
  },
};

export interface SurfacePatch {
  floor?: Partial<RoomSurfaces['floor']>;
  walls?: Partial<WallFinish>;
  /** SCN1: apply `walls` to this wall only (an accent wall); the override starts from the shared finish. */
  wallSide?: WallSide;
  /** SCN1: drop this wall's override, so it shows the shared finish again. */
  resetWall?: WallSide;
  /** HOUSE1 (SPEC §47.2): change one room of a house (its `cellSurfaces`, started from what it shows now). */
  cellId?: string;
  /** HOUSE1: with `cellId`, drop the room's own surfaces so it shows the house default again. */
  resetCell?: boolean;
  coalesce?: string;
}

function surfacesLabel({ floor, walls, wallSide, resetWall, resetCell }: SurfacePatch): string {
  if (resetCell) return 'Reset room surfaces';
  if (floor) return 'Change floor';
  if (resetWall) return 'Reset accent wall';
  if (wallSide) return 'Change accent wall';
  return walls?.wallpaperId !== undefined ? 'Change wall finish' : 'Change walls';
}

/** A detached copy of a (possibly draft) value. */
function copyOf<T>(value: T): T {
  return structuredClone(isDraft(value) ? (current(value as Draft<T>) as T) : value);
}

function patchFinish(target: Draft<WallFinish>, walls: Partial<WallFinish>): void {
  if (walls.paint !== undefined) target.paint = walls.paint;
  if (walls.wallpaperId !== undefined) target.wallpaperId = walls.wallpaperId;
  if (walls.wallpaperColor !== undefined) target.wallpaperColor = walls.wallpaperColor;
}

export const setRoomSurfaces: Command<SurfacePatch> = {
  type: 'room/surfaces',
  label: surfacesLabel,
  coalesceKey: ({ coalesce }) => coalesce,
  apply: (doc, { floor, walls, wallSide, resetWall, cellId, resetCell }) => {
    const room = doc.room;
    if (!room) return;
    if (cellId && resetCell) {
      if (room.cellSurfaces) {
        delete room.cellSurfaces[cellId];
        if (Object.keys(room.cellSurfaces).length === 0) delete room.cellSurfaces;
      }
      return;
    }
    // HOUSE1: one room of a house gets its own copy of what it shows now, then the patch applies to that copy.
    const own = cellId ? ((room.cellSurfaces ??= {})[cellId] ??= {}) : null;
    if (own && floor) own.floor ??= copyOf(room.surfaces.floor);
    if (own && (walls || resetWall)) own.walls ??= copyOf(room.surfaces.walls);
    const surfaces = own ?? room.surfaces;
    if (floor && surfaces.floor) {
      const target = surfaces.floor;
      if (floor.materialId !== undefined) target.materialId = floor.materialId;
      if ('color' in floor) {
        if (floor.color === undefined) delete target.color;
        else target.color = floor.color;
      }
    }
    const shared = surfaces.walls;
    if (!shared) return;
    if (resetWall && shared.overrides) {
      delete shared.overrides[resetWall];
      if (Object.keys(shared.overrides).length === 0) delete shared.overrides;
    }
    if (walls) {
      if (wallSide) {
        const overrides = (shared.overrides ??= {});
        const target = (overrides[wallSide] ??= { paint: shared.paint, wallpaperId: shared.wallpaperId, wallpaperColor: shared.wallpaperColor });
        patchFinish(target, walls);
      } else {
        patchFinish(shared, walls);
      }
    }
  },
};

/** S2 (SPEC §29.6 a): the per-room "Hide ceiling" flag; cameras skip the ceiling, shadows keep it (lighting unchanged). */
export const setHideCeiling: Command<{ hide: boolean }> = {
  type: 'room/hideCeiling',
  label: ({ hide }) => (hide ? 'Hide ceiling' : 'Show ceiling'),
  apply: (doc, { hide }) => {
    if (doc.room) doc.room.hideCeiling = hide;
  },
};
