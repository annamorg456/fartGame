// Light commands (SPEC §34.2, LGT1): edit light parameters (nested partial patches, clamped), and instantiate or update
// the preset lights from a plan (src/rooms/lighting/presetsToEntities.ts). Each is one undo step; slider drags coalesce.
import type { Draft } from 'immer';
import {
  ASPECT_RANGE, clampKelvin, INTENSITY_MAX, type LightColor, type LightFlicker, type LightType, RANGE_MAX, SIZE_RANGE,
  SPOT_ANGLE_RANGE, defaultLightParams,
} from '../../rooms/lighting/lightEntity.ts';
import { applyPlan, type PresetLightPlan } from '../../rooms/lighting/presetsToEntities.ts';
import type { Command } from '../store.ts';
import type { Id, LightEntity } from '../types.ts';

export interface LightPatch {
  type?: LightType;
  on?: boolean;
  intensity?: number;
  color?: LightColor;
  size?: number;
  aspect?: number;
  range?: number;
  castShadow?: boolean;
  spot?: { angleDeg?: number; penumbra?: number; aimAt?: { targetId: Id; bone?: string } | null };
  /** null removes the flicker. */
  flicker?: Partial<LightFlicker> | null;
  /** LGT2: null brings back a light a rig dimmed. */
  rigDim?: null;
}

const clamp = (v: number, min: number, max: number): number => (Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min);

/** Applies a patch to a light (draft or plain object). Practicals keep their type; others never become practicals. */
export function applyLightPatch(light: LightEntity | Draft<LightEntity>, patch: LightPatch): void {
  if (patch.type !== undefined && patch.type !== light.type && patch.type !== 'practical' && light.type !== 'practical') {
    const defaults = defaultLightParams(patch.type);
    light.type = patch.type;
    light.size = defaults.size;
    if (patch.type === 'area') light.aspect = light.aspect ?? defaults.aspect;
    if (patch.type === 'spot') light.spot = light.spot ?? defaults.spot;
    if (patch.type === 'sun' || patch.type === 'area') light.range = 0;
  }
  if (patch.on !== undefined) light.on = patch.on;
  if (patch.intensity !== undefined) light.intensity = clamp(patch.intensity, 0, INTENSITY_MAX);
  if (patch.color) {
    light.color = patch.color.mode === 'kelvin'
      ? { mode: 'kelvin', kelvin: clampKelvin(patch.color.kelvin) }
      : { mode: 'rgb', hex: /^#[0-9a-fA-F]{6}$/.test(patch.color.hex) ? patch.color.hex.toLowerCase() : '#ffffff' };
  }
  if (patch.size !== undefined) {
    const [lo, hi] = SIZE_RANGE[light.type];
    light.size = clamp(patch.size, lo, hi);
  }
  if (patch.aspect !== undefined) light.aspect = clamp(patch.aspect, ASPECT_RANGE[0], ASPECT_RANGE[1]);
  if (patch.range !== undefined) light.range = clamp(patch.range, 0, RANGE_MAX);
  if (patch.castShadow !== undefined) light.castShadow = patch.castShadow;
  if (patch.spot) {
    const spot = (light.spot ??= { angleDeg: 30, penumbra: 0.45 });
    if (patch.spot.angleDeg !== undefined) spot.angleDeg = clamp(patch.spot.angleDeg, SPOT_ANGLE_RANGE[0], SPOT_ANGLE_RANGE[1]);
    if (patch.spot.penumbra !== undefined) spot.penumbra = clamp(patch.spot.penumbra, 0, 1);
    if (patch.spot.aimAt === null) delete spot.aimAt;
    else if (patch.spot.aimAt && patch.spot.aimAt.targetId !== light.id) spot.aimAt = { ...patch.spot.aimAt };
  }
  if (patch.flicker === null) delete light.flicker;
  else if (patch.flicker) {
    const f = (light.flicker ??= { amount: 0.3, speed: 5, seed: 1 });
    if (patch.flicker.amount !== undefined) f.amount = clamp(patch.flicker.amount, 0, 1);
    if (patch.flicker.speed !== undefined) f.speed = clamp(patch.flicker.speed, 0, 60);
    if (patch.flicker.seed !== undefined) f.seed = Math.round(Number.isFinite(patch.flicker.seed) ? patch.flicker.seed : 1);
    if (patch.flicker.hueK !== undefined) f.hueK = clamp(patch.flicker.hueK, 0, 5000);
  }
  if (patch.rigDim === null) delete light.rigDim;
}

export const setLight: Command<{ ids: Id[]; patch: LightPatch; label: string; coalesce?: string }> = {
  type: 'light/set',
  label: ({ label }) => label,
  coalesceKey: ({ coalesce }) => coalesce,
  apply: (doc, { ids, patch }) => {
    for (const id of ids) {
      const light = doc.entities[id];
      if (light?.kind === 'light') applyLightPatch(light, patch);
    }
  },
};

/**
 * Applies a lighting preset (SPEC §9.4, §34.2): the preset id, its lights from `plan` (edited lights in `keep` stay as
 * they are). Lamp toggles of older files are consumed; intensity and temperature are kept.
 */
export const applyLightingPreset: Command<{ presetId: string; label: string; plan?: PresetLightPlan; keep?: Id[] }> = {
  type: 'lighting/preset',
  label: ({ label }) => `Lighting: ${label}`,
  apply: (doc, { presetId, plan, keep }) => {
    doc.lighting.presetId = presetId;
    doc.lighting.lamps = {};
    if (plan) {
      applyPlan(doc, plan, keep);
      doc.lighting.presetLights = true;
    }
  },
};

/** Creates the preset and lamp lights of a document (files from before LGT1, or lamps added without one). */
export const instantiatePresetLights: Command<{ plan: PresetLightPlan }> = {
  type: 'lighting/instantiate',
  label: () => 'Create preset lights',
  apply: (doc, { plan }) => {
    applyPlan(doc, plan);
    doc.lighting.presetLights = true;
    doc.lighting.lamps = {};
  },
};

/** Ids of the lights that belong to a lamp prop (its practical lights). */
export function practicalsOf(entities: Readonly<Record<Id, { kind: string; practical?: { propId: Id } }>>, propId: Id): Id[] {
  return Object.entries(entities).filter(([, e]) => e.kind === 'light' && e.practical?.propId === propId).map(([id]) => id);
}
