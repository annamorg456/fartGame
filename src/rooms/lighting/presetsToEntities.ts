// Lighting presets as light entities (SPEC §34.2, LGT1). A preset's sun, window fill and key become `presetOwned` light
// entities (one per `presetSlot`), and every lamp prop gets a practical light that switches its glowing shade. Applying
// a preset plans which entities to add, update or remove; lights the user edited since the previous preset are listed
// so the app can ask before overwriting them. The same plan instantiates the lights of documents from before LGT1
// (with their old per-lamp toggles). Pure: ids come from the caller.
import { Euler, Matrix4, Vector3 } from 'three';
import type { RoomInfo } from '../../assets/manifest.ts';
import type { Entity, Id, LightEntity, PropEntity, Vec3 } from '../../document/types.ts';
import { defaultLightParams, lightSignature, type PresetSlot } from './lightEntity.ts';
import { cellTuning, type LightingPreset } from './preset.ts';
import { propCellId } from '../layout.ts';
import { fitShadowCamera, LAMP_CANDELA, roomBounds, sunDirection, windowPlanes } from './resolve.ts';

/** A lamp asset's light (manifest `light`): offset in the lamp's local space, Kelvin and relative intensity. */
export interface LampLightInfo {
  type: 'point' | 'spot';
  position: Vec3;
  kelvin: number;
  intensity: number;
}

export const PRESET_LIGHT_NAMES: Readonly<Record<Exclude<PresetSlot, 'lamp'>, string>> = {
  sun: 'Sun', window: 'Window light', key: 'Key light',
};

/** Lamp level without a room (the studio light; B4 used 0.6). */
export const STUDIO_LAMP_SCALE = 0.6;

const DEG = 180 / Math.PI;
const UP = new Vector3(0, 1, 0);
const round = (v: number, f = 1000): number => {
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
};
const round3 = (v: Vec3): Vec3 => [round(v[0]), round(v[1]), round(v[2])];

/** XYZ Euler degrees that point an object's −Z from `from` toward `to` (three.js light/camera `lookAt`). */
export function rotationToward(from: Vec3, to: Vec3): Vec3 {
  const eye = new Vector3(...from);
  const target = new Vector3(...to);
  if (eye.distanceToSquared(target) < 1e-12) return [0, 0, 0];
  const dir = target.clone().sub(eye).normalize();
  const up = Math.abs(dir.dot(UP)) > 0.999 ? new Vector3(0, 0, -1) : UP;
  const m = new Matrix4().lookAt(eye, target, up);
  const e = new Euler().setFromRotationMatrix(m, 'XYZ');
  return [round(e.x * DEG, 100), round(e.y * DEG, 100), round(e.z * DEG, 100)];
}

function light(id: Id, name: string, position: Vec3, rotationDeg: Vec3, params: Partial<LightEntity> & Pick<LightEntity, 'type'>): LightEntity {
  return {
    kind: 'light', id, name, transform: { position: round3(position), rotationDeg, scale: [1, 1, 1] },
    parentId: null, visible: true, locked: false, ...defaultLightParams(params.type), ...params, presetOwned: true,
  };
}

/** The preset's own lights (sun, window fill, key), with ids from `idFor(slot)`. */
export function presetSlotLights(preset: LightingPreset, room: RoomInfo, idFor: (slot: PresetSlot) => Id): LightEntity[] {
  const out: LightEntity[] = [];
  if (preset.sun) {
    const sun = preset.sun;
    const fit = fitShadowCamera(sunDirection(sun.dirDeg[0], sun.dirDeg[1]), roomBounds(room));
    out.push(light(idFor('sun'), PRESET_LIGHT_NAMES.sun, fit.position, rotationToward(fit.position, fit.target), {
      type: 'sun', intensity: sun.intensity, color: { mode: 'kelvin', kelvin: sun.kelvin }, size: sun.shadow.radius,
      castShadow: true, presetSlot: 'sun',
    }));
  }
  if (preset.windowFill) {
    // HOUSE1: a window fill per window (a single room has one); the index tells them apart when a preset is re-applied.
    const planes = windowPlanes(room);
    planes.forEach((plane, index) => {
      const name = planes.length > 1 ? `${PRESET_LIGHT_NAMES.window} ${index + 1}` : PRESET_LIGHT_NAMES.window;
      out.push(light(idFor('window'), name, plane.position, rotationToward(plane.position, plane.lookAt), {
        type: 'area', intensity: round((preset.windowFill?.intensity ?? 0) * (cellTuning(preset, plane.cell).windowGain ?? 1)), color: { mode: 'kelvin', kelvin: preset.windowFill?.kelvin ?? 6500 },
        size: round(plane.width), aspect: round(plane.height / plane.width), castShadow: false, presetSlot: 'window',
        ...(index > 0 ? { presetIndex: index } : {}),
      }));
    });
  }
  if (preset.key) {
    const key = preset.key;
    out.push(light(idFor('key'), PRESET_LIGHT_NAMES.key, key.position, rotationToward(key.position, key.target), {
      type: 'spot', intensity: key.intensity, color: { mode: 'kelvin', kelvin: key.kelvin }, size: 0.1, castShadow: true,
      spot: { angleDeg: key.angleDeg, penumbra: key.penumbra }, presetSlot: 'key',
    }));
  }
  return out;
}

/** A lamp's practical light: local to the lamp at the asset's light offset, `scale` × the lamp's own level. */
export function practicalLight(prop: PropEntity, lamp: LampLightInfo, id: Id, on: boolean, scale: number): LightEntity {
  return light(id, `${prop.name} light`, lamp.position, [-90, 0, 0], {
    type: 'practical', on, intensity: round(lamp.intensity * LAMP_CANDELA * scale), color: { mode: 'kelvin', kelvin: lamp.kelvin },
    size: 0.15, castShadow: true, practical: { propId: prop.id }, presetSlot: 'lamp',
  });
}

/**
 * Lamp default of a preset (null = the studio light without a room: lamps on at the studio level). HOUSE4: in a house,
 * `cellId` (the lamp's room) applies the preset's per-room tuning.
 */
export function presetLampDefaults(preset: LightingPreset | null, cellId?: string | null): { on: boolean; scale: number } {
  if (!preset) return { on: true, scale: STUDIO_LAMP_SCALE };
  const tuning = cellTuning(preset, cellId);
  return { on: tuning.lampsOn ?? preset.lampsOn, scale: preset.lampScale * (tuning.lampGain ?? 1) };
}

export interface PresetLightPlan {
  add: LightEntity[];
  /** Existing entities with their new values (same id, name, visibility and lock). */
  update: LightEntity[];
  remove: Id[];
  /** Preset lights the user changed since `previous` was applied (only when `previous` is given). */
  edited: Id[];
}

export interface PlanInput {
  entities: Readonly<Record<Id, Entity>>;
  order: readonly Id[];
  /** The preset to apply; null = no room (only lamp lights, at the studio level). */
  preset: LightingPreset | null;
  room: RoomInfo | null;
  lampOf: (assetId: string) => LampLightInfo | undefined;
  newId: () => Id;
  /** The preset applied until now, to find edited lights (undefined: nothing counts as edited). */
  previous?: LightingPreset | null;
  /** Files from before LGT1: per-lamp toggles (prop id → on) instead of the preset default. */
  lampsOn?: Readonly<Record<Id, boolean>>;
  /** Only create what is missing (lamps added later, documents being upgraded): never update or remove. */
  missingOnly?: boolean;
}

const stripName = (e: LightEntity): string => lightSignature(e);
/** A preset light's slot with its index ('window#2'). */
const slotKey = (e: Pick<LightEntity, 'presetSlot' | 'presetIndex'>): string => `${e.presetSlot ?? ''}#${e.presetIndex ?? 0}`;
/** Practical toggles reset to the preset default without asking (SPEC §9.4), so `on` does not count as an edit. */
const practicalSignature = (e: LightEntity): string => lightSignature({ ...e, on: true });

export function planPresetLights(input: PlanInput): PresetLightPlan {
  const { entities, order, preset, room, lampOf, newId } = input;
  const plan: PresetLightPlan = { add: [], update: [], remove: [], edited: [] };
  const lights = order.map((id) => entities[id]).filter((e): e is LightEntity => e?.kind === 'light');
  // Keyed by slot and index (HOUSE1: a window fill per window).
  const bySlot = new Map<string, LightEntity>();
  const byLamp = new Map<Id, LightEntity>();
  for (const l of lights) {
    if (l.practical) {
      if (!byLamp.has(l.practical.propId)) byLamp.set(l.practical.propId, l);
    } else if (l.presetOwned && l.presetSlot && l.presetSlot !== 'lamp' && !bySlot.has(slotKey(l))) bySlot.set(slotKey(l), l);
  }

  // LGT2: a rig's dimming survives a preset switch (the rig is still in the scene).
  const keep = (existing: LightEntity, next: LightEntity): LightEntity => ({
    ...next, id: existing.id, name: existing.name, visible: existing.visible, locked: existing.locked,
    ...(existing.rigDim ? { rigDim: existing.rigDim } : {}),
  });

  // Edited since the previous preset: compare with what the previous preset made.
  if (input.previous !== undefined && !input.missingOnly) {
    const before = input.previous && room ? presetSlotLights(input.previous, room, (s) => `@${s}`) : [];
    for (const [slot, existing] of bySlot) {
      const expected = before.find((b) => slotKey(b) === slot);
      if (expected && stripName(keep(existing, expected)) !== stripName(existing)) plan.edited.push(existing.id);
    }
    for (const [propId, existing] of byLamp) {
      const prop = entities[propId];
      const lamp = prop?.kind === 'prop' ? lampOf(prop.assetId) : undefined;
      if (!existing.presetOwned || !prop || prop.kind !== 'prop' || !lamp) continue;
      const lampsBefore = presetLampDefaults(input.previous, propCellId(room ?? undefined, prop));
      const expected = practicalLight(prop, lamp, existing.id, existing.on, lampsBefore.scale);
      if (practicalSignature(keep(existing, expected)) !== practicalSignature(existing)) plan.edited.push(existing.id);
    }
  }

  const wanted = preset && room ? presetSlotLights(preset, room, () => newId()) : [];
  if (!input.missingOnly) {
    for (const next of wanted) {
      const existing = next.presetSlot ? bySlot.get(slotKey(next)) : undefined;
      if (existing) plan.update.push(keep(existing, next));
      else plan.add.push(next);
    }
    for (const [slot, existing] of bySlot) if (!wanted.some((w) => slotKey(w) === slot)) plan.remove.push(existing.id);
  } else if (bySlot.size === 0) {
    plan.add.push(...wanted);
  }

  for (const id of order) {
    const prop = entities[id];
    if (prop?.kind !== 'prop') continue;
    const lamp = lampOf(prop.assetId);
    if (!lamp) continue;
    // HOUSE4: the lamp's room tunes its default (in a house).
    const lamps = presetLampDefaults(preset, propCellId(room ?? undefined, prop));
    const existing = byLamp.get(prop.id);
    const on = input.lampsOn?.[prop.id] ?? lamps.on;
    if (!existing) plan.add.push(practicalLight(prop, lamp, newId(), on, lamps.scale));
    else if (!input.missingOnly && existing.presetOwned) plan.update.push(keep(existing, practicalLight(prop, lamp, existing.id, on, lamps.scale)));
  }
  return plan;
}

/** Applies a plan to a document (draft or plain), skipping `keep` ids. New lights go after the room furniture, lamp lights right after their lamp. */
export function applyPlan(doc: { entities: Record<Id, Entity>; order: Id[] }, plan: PresetLightPlan, keep: readonly Id[] = []): void {
  const kept = new Set(keep);
  for (const id of plan.remove) {
    if (kept.has(id)) continue;
    delete doc.entities[id];
  }
  if (plan.remove.length) doc.order = doc.order.filter((id) => doc.entities[id]);
  for (const next of plan.update) {
    if (kept.has(next.id) || doc.entities[next.id]?.kind !== 'light') continue;
    doc.entities[next.id] = structuredClone(next);
  }
  for (const next of plan.add) {
    if (doc.entities[next.id]) continue;
    doc.entities[next.id] = structuredClone(next);
    const lampIndex = next.practical ? doc.order.indexOf(next.practical.propId) : -1;
    if (lampIndex >= 0) {
      doc.order.splice(lampIndex + 1, 0, next.id);
      continue;
    }
    let at = 0;
    doc.order.forEach((id, i) => {
      const e = doc.entities[id];
      if ((e?.kind === 'prop' && e.roomOwned) || (e?.kind === 'light' && e.presetOwned && !e.practical)) at = i + 1;
    });
    doc.order.splice(at, 0, next.id);
  }
}
