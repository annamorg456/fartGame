// Room and material actions shared by the Library, Properties and the viewport. Each is one command (one undo step).
import type { AssetEntry } from '../assets/manifest.ts';
import { setMaterialOverride } from '../document/commands/materials.ts';
import { loadRoom, removeRoom, setRoomSurfaces, type SurfacePatch } from '../document/commands/room.ts';
import { createId } from '../document/factory.ts';
import { docs } from '../document/store.ts';
import type { Id, MaterialOverride } from '../document/types.ts';
import { type CellInfo, goToPose, isHouse, openingPoint, OUTSIDE, roomCells } from '../rooms/cells.ts';
import { createRoomProps, roomInstanceFromAsset } from '../rooms/layout.ts';
import { useAssets } from './assets.ts';
import { lampOf } from './lightActions.ts';
import { DEFAULT_PRESET, isPresetId } from '../rooms/lighting/preset.ts';
import { loadPreset } from '../rooms/lighting/presetCache.ts';
import { planPresetLights, type PresetLightPlan } from '../rooms/lighting/presetsToEntities.ts';
import { editor } from './editorStore.ts';
import { withSceneLoading } from '../viewport/loading/sceneLoading.ts';

/** Selection id of the room shell (floor, walls) in the editor selection. Never a document entity id. */
export const ROOM_SELECTION = '@room';

/**
 * Loads a room (one step). LGT1: its preset's lights and its lamps' lights come with it (the preset loads first).
 * Behind the viewport's loading screen (SPEC §20.2).
 */
export function loadRoomFromAsset(entry: AssetEntry): void {
  void withSceneLoading(`Loading ${entry.name}`, () => loadRoomWithLights(entry));
}

/**
 * The room swap itself (one step, no loading screen of its own). HOUSE3: `focus` false keeps the view (the house bench
 * sets its camera after the swap).
 */
export async function loadRoomWithLights(entry: AssetEntry, focus = true): Promise<void> {
  const registry = useAssets.getState().registry;
  if (!registry || !entry.room) return;
  const { props, missing } = createRoomProps(entry, (id) => registry.get(id), createId);
  const before = docs.store.getState().doc;
  const presetId = isPresetId(before.lighting.presetId) ? before.lighting.presetId : DEFAULT_PRESET;
  const key = `lighting.${presetId}`;
  let lights: PresetLightPlan | undefined;
  try {
    const preset = entry.files[key] ? await loadPreset(registry.url(entry, key)) : null;
    const doc = docs.store.getState().doc;
    // The document as it will be after the swap: the old room's furniture, lamp lights and preset lights are gone.
    const gone = new Set(Object.values(doc.entities)
      .filter((e) => (e.kind === 'prop' && e.roomOwned) || (e.kind === 'light' && e.presetOwned && !e.practical))
      .map((e) => e.id));
    for (const e of Object.values(doc.entities)) if (e.kind === 'light' && e.practical && gone.has(e.practical.propId)) gone.add(e.id);
    const entities = Object.fromEntries([...Object.entries(doc.entities).filter(([id]) => !gone.has(id)), ...props.map((p) => [p.id, p] as const)]);
    const order = [...props.map((p) => p.id), ...doc.order.filter((id) => !gone.has(id))];
    lights = planPresetLights({ entities, order, preset, room: entry.room, lampOf, newId: createId });
  } catch (error) {
    console.warn(error);
  }
  docs.dispatch(loadRoom, { room: roomInstanceFromAsset(entry), props, name: entry.name, lights });
  editor.select([]);
  if (focus) editor.requestFocus();
  if (missing.length > 0) editor.toast(`${missing.length} piece(s) of the room are not installed and were skipped`, 'error');
  else editor.toast(`${entry.name} loaded`, 'success');
}

export function removeCurrentRoom(): void {
  docs.dispatch(removeRoom, {});
  editor.select([]);
}

export function selectRoom(additive = false): void {
  if (additive) editor.toggleSelected(ROOM_SELECTION);
  else editor.select([ROOM_SELECTION]);
}

export function setSurfaces(patch: SurfacePatch): void {
  docs.dispatch(setRoomSurfaces, patch);
}

/** HOUSE1: the rooms of the loaded house (empty for a single room or no room). */
export function houseCells(): CellInfo[] {
  const room = docs.store.getState().doc.room;
  const info = room ? useAssets.getState().registry?.get(room.assetId)?.room : undefined;
  return info && isHouse(info) ? roomCells(info) : [];
}

/**
 * HOUSE1 (SPEC §47.3): "Go to" a room of the house: the editor view stands inside it at eye height (1.6 m), near the
 * door it is entered through (an opening to another room; the front door last), looking across the room.
 */
export function goToRoom(cellId: string): void {
  const room = docs.store.getState().doc.room;
  const info = room ? useAssets.getState().registry?.get(room.assetId)?.room : undefined;
  const cell = info?.cells?.find((c) => c.id === cellId);
  if (!info || !cell) return;
  const openings = (info.openings ?? []).filter((o) => o.between.includes(cellId));
  const entry = openings.find((o) => !o.between.includes(OUTSIDE)) ?? openings[0];
  const pose = goToPose(cell, entry ? openingPoint(cell, entry) : undefined);
  editor.requestPose(pose.position, pose.target);
}

export function setPropMaterial(ids: Id[], slot: string, override: Partial<MaterialOverride> | null, coalesce?: string): void {
  docs.dispatch(setMaterialOverride, { ids, slot, override, coalesce });
}
