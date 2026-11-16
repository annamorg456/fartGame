// Light actions (SPEC §34.2, LGT1): add a light in front of the editor view, edit lights, switch them, the practical
// light of a new lamp, applying a lighting preset with its light entities (asking before overwriting edited ones), and
// the load-time sync that instantiates the preset and lamp lights of files from before LGT1. Each change is one
// command (one undo step); slider drags coalesce.
import { Vector3 } from 'three';
import { applyLightingPreset, instantiatePresetLights, type LightPatch, setLight } from '../document/commands/light.ts';
import { addEntity } from '../document/commands/entities.ts';
import { createId, createLight } from '../document/factory.ts';
import { docs } from '../document/store.ts';
import type { Id, LightEntity, PropEntity, SceneDoc, Vec3 } from '../document/types.ts';
import { LIGHT_TYPE_LABELS, type LightType } from '../rooms/lighting/lightEntity.ts';
import { DEFAULT_PRESET, isPresetId, type LightingPreset, PRESET_LABELS, type PresetId } from '../rooms/lighting/preset.ts';
import { loadPreset } from '../rooms/lighting/presetCache.ts';
import {
  type LampLightInfo, planPresetLights, practicalLight, presetLampDefaults, rotationToward,
} from '../rooms/lighting/presetsToEntities.ts';
import { sunDirection } from '../rooms/lighting/resolve.ts';
import { propCellId } from '../rooms/layout.ts';
import { useViewportLighting } from '../viewport/lighting/lightingStore.ts';
import { viewState } from '../viewport/objects.ts';
import { useAssets } from './assets.ts';
import { editor } from './editorStore.ts';

const doc = (): SceneDoc => docs.store.getState().doc;

export function lampOf(assetId: string): LampLightInfo | undefined {
  return useAssets.getState().registry?.get(assetId)?.light;
}

function nextName(base: string): string {
  const names = new Set(Object.values(doc().entities).map((e) => e.name));
  if (!names.has(base)) return base;
  let n = 2;
  while (names.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

/** Where a new light goes: aimed at the point 3 m in front of the editor view (on the floor or above it). */
function placement(type: LightType): { position: Vec3; rotationDeg: Vec3 } {
  const camera = viewState.camera;
  const target = new Vector3(0, 0.8, 0);
  const side = new Vector3(1, 0, 1).normalize();
  if (camera) {
    const dir = camera.getWorldDirection(new Vector3());
    target.copy(camera.position).addScaledVector(dir, 3);
    target.y = Math.max(0.6, Math.min(1.6, target.y));
    side.set(camera.position.x - target.x, 0, camera.position.z - target.z);
    if (side.lengthSq() < 1e-6) side.set(1, 0, 1);
    side.normalize();
  }
  const to: Vec3 = [target.x, target.y, target.z];
  let from: Vec3;
  if (type === 'sun') {
    const d = sunDirection(225, 45);
    from = [to[0] + d[0] * 6, to[1] + d[1] * 6, to[2] + d[2] * 6];
  } else if (type === 'point') {
    from = [to[0], to[1] + 1.2, to[2]];
  } else {
    from = [to[0] + side.x * 1.2, to[1] + 1.4, to[2] + side.z * 1.2];
  }
  const round = (v: number): number => Math.round(v * 1000) / 1000;
  const position: Vec3 = [round(from[0]), round(from[1]), round(from[2])];
  return { position, rotationDeg: type === 'point' ? [-90, 0, 0] : rotationToward(position, to) };
}

/** Adds a light of `type` aimed at what the editor view looks at, and selects it. */
export function addLight(type: Exclude<LightType, 'practical'>): Id {
  const id = createId();
  const { position, rotationDeg } = placement(type);
  const entity = createLight(id, type, nextName(LIGHT_TYPE_LABELS[type]), position, rotationDeg);
  docs.dispatch(addEntity, { entity });
  editor.select([id]);
  return id;
}

/** Edits lights (one step; `coalesce` merges a slider drag). */
export function editLights(ids: readonly Id[], patch: LightPatch, label: string, coalesce?: string): void {
  docs.dispatch(setLight, { ids: [...ids], patch, label, coalesce });
}

export function setLightOn(id: Id, on: boolean): void {
  const light = doc().entities[id];
  if (light?.kind !== 'light') return;
  editLights([id], { on }, `${on ? 'Turn on' : 'Turn off'} ${light.name}`);
}

/** The practical light of a lamp prop (the first one). */
export function practicalOf(propId: Id, entities: SceneDoc['entities'] = doc().entities): LightEntity | undefined {
  for (const e of Object.values(entities)) if (e.kind === 'light' && e.practical?.propId === propId) return e;
  return undefined;
}

/** The practical light a lamp prop gets when it is added (the current preset's lamp default, or the studio level). */
export function practicalForNewLamp(prop: PropEntity): LightEntity | null {
  const lamp = lampOf(prop.assetId);
  if (!lamp) return null;
  const room = doc().room;
  const preset = room ? useViewportLighting.getState().preset : null;
  // HOUSE4: in a house the lamp's room tunes its default.
  const info = room ? useAssets.getState().registry?.get(room.assetId)?.room : undefined;
  const { on, scale } = presetLampDefaults(preset, propCellId(info, prop));
  return practicalLight(prop, lamp, createId(), on, scale);
}

function presetUrl(presetId: PresetId): string | null {
  const registry = useAssets.getState().registry;
  const room = doc().room;
  const asset = room && registry ? registry.get(room.assetId) : undefined;
  const key = `lighting.${presetId}`;
  return asset && registry && asset.files[key] ? registry.url(asset, key) : null;
}

const currentPresetId = (d: SceneDoc): PresetId => (isPresetId(d.lighting.presetId) ? d.lighting.presetId : DEFAULT_PRESET);

/**
 * Applies a lighting preset (SPEC §9.4, §34.2): creates or updates its `presetOwned` light entities. Lights edited
 * since the current preset was applied are listed first: the user overwrites them or keeps them.
 */
export async function applyPresetWithLights(presetId: PresetId): Promise<void> {
  const label = PRESET_LABELS[presetId];
  const url = presetUrl(presetId);
  const room = doc().room ? useAssets.getState().registry?.get(doc().room?.assetId ?? '')?.room : undefined;
  if (!url || !room) {
    docs.dispatch(applyLightingPreset, { presetId, label });
    return;
  }
  const before = doc();
  const previousUrl = presetUrl(currentPresetId(before));
  let preset: LightingPreset;
  let previous: LightingPreset | null;
  try {
    [preset, previous] = await Promise.all([loadPreset(url), previousUrl ? loadPreset(previousUrl).catch(() => null) : Promise.resolve(null)]);
  } catch (error) {
    console.warn(error);
    editor.toast(`Could not load the ${label} preset`, 'error');
    return;
  }
  const now = doc();
  const plan = planPresetLights({
    entities: now.entities, order: now.order, preset, room, lampOf, newId: createId,
    previous: now.lighting.presetLights ? previous : undefined,
    lampsOn: now.lighting.presetLights ? undefined : now.lighting.lamps,
  });
  const run = (keep: Id[]): void => docs.dispatch(applyLightingPreset, { presetId, label, plan, keep });
  if (plan.edited.length === 0) {
    run([]);
    return;
  }
  const names = plan.edited.map((id) => now.entities[id]?.name ?? id).join(', ');
  editor.set({
    dialog: {
      kind: 'confirm',
      title: 'Overwrite edited lights?',
      message: `You changed ${plan.edited.length === 1 ? 'this preset light' : 'these preset lights'}: ${names}. ${label} resets ${plan.edited.length === 1 ? 'it' : 'them'} to the preset.`,
      confirmLabel: 'Overwrite',
      onConfirm: () => run([]),
      secondaryLabel: 'Keep my edits',
      onSecondary: () => run(plan.edited),
    },
  });
}

let syncing = false;

/** Instantiates the preset and lamp lights of a document that has none yet (files from before LGT1). */
async function syncPresetLights(): Promise<void> {
  const registry = useAssets.getState().registry;
  const start = doc();
  if (syncing || !registry || start.lighting.presetLights) return;
  syncing = true;
  try {
    const roomAsset = start.room ? registry.get(start.room.assetId) : undefined;
    const url = start.room ? presetUrl(currentPresetId(start)) : null;
    const preset = url ? await loadPreset(url).catch((error: unknown) => {
      console.warn(error);
      return null;
    }) : null;
    // A room whose preset file failed to load keeps waiting (its sun and window light would be lost otherwise).
    if (url && !preset) return;
    const now = doc();
    if (now.lighting.presetLights || now.room?.assetId !== start.room?.assetId) return;
    const plan = planPresetLights({
      entities: now.entities, order: now.order, preset, room: roomAsset?.room ?? null, lampOf, newId: createId,
      lampsOn: now.lighting.lamps, missingOnly: true,
    });
    docs.amend(instantiatePresetLights, { plan });
  } finally {
    syncing = false;
  }
}

/** Keeps documents' preset lights instantiated (after open, template load, restore, or when the manifest arrives). */
export function installPresetLightSync(): void {
  const check = (): void => {
    if (!doc().lighting.presetLights) void syncPresetLights();
  };
  docs.store.subscribe(check);
  useAssets.subscribe(check);
  check();
}
