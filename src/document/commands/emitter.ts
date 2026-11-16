// Emitter commands (SPEC §22.2–§22.3, P1): edit any parameter (clamped), the mode, start, seed and attachment, or
// apply a preset (its params and mode; the palette is kept unless given). Each is one undo step; drags coalesce.
import type { Draft } from 'immer';
import {
  clampParam, type EmissionMode, type EmitterAttach, type EmitterParams, type NumericParamKey, type PaletteId,
  sanitizeMode, type Vec3,
} from '../../particles/params.ts';
import { presetValues } from '../../particles/presets.ts';
import { type FartShape, sanitizeShape } from '../../particles/shape.ts';
import type { Command } from '../store.ts';
import type { EmitterEntity, Id } from '../types.ts';

export interface EmitterPatch {
  params?: Partial<Record<NumericParamKey, number>>;
  palette?: PaletteId;
  direction?: Vec3;
  mode?: EmissionMode;
  start?: number;
  seed?: number;
  attach?: EmitterAttach;
  /** P6 (§22.6): merged into the effect's shape (a key set to undefined = the preset's); null = neutral. */
  shape?: Partial<FartShape> | null;
}

export function applyEmitterPatch(emitter: EmitterEntity | Draft<EmitterEntity>, patch: EmitterPatch): void {
  const p: EmitterParams = emitter.params;
  if (patch.params) {
    for (const [key, value] of Object.entries(patch.params) as Array<[NumericParamKey, number]>) p[key] = clampParam(key, value);
    if (patch.params.lifetimeMin !== undefined && p.lifetimeMin > p.lifetimeMax) p.lifetimeMax = p.lifetimeMin;
    if (patch.params.lifetimeMax !== undefined && p.lifetimeMax < p.lifetimeMin) p.lifetimeMin = p.lifetimeMax;
  }
  if (patch.palette) p.palette = patch.palette;
  if (patch.direction && patch.direction.every(Number.isFinite) && Math.hypot(...patch.direction) > 1e-6) {
    p.direction = [...patch.direction];
  }
  if (patch.mode) emitter.mode = sanitizeMode(patch.mode);
  if (patch.start !== undefined && Number.isFinite(patch.start)) emitter.start = Math.min(3600, Math.max(0, patch.start));
  if (patch.seed !== undefined && Number.isFinite(patch.seed)) emitter.seed = Math.round(patch.seed);
  if (patch.attach) emitter.attach = structuredClone(patch.attach);
  if ('shape' in patch) {
    const merged: Record<string, unknown> = patch.shape === null ? {} : { ...emitter.shape };
    for (const [key, value] of Object.entries(patch.shape ?? {})) {
      if (value === undefined) delete merged[key];
      else merged[key] = value;
    }
    const clean = sanitizeShape(merged as Partial<FartShape>);
    if (Object.keys(clean).length) emitter.shape = clean;
    else delete emitter.shape;
  }
}

export const setEmitter: Command<{ ids: Id[]; patch: EmitterPatch; label: string; coalesce?: string }> = {
  type: 'emitter/set',
  label: ({ label }) => label,
  coalesceKey: ({ coalesce }) => coalesce,
  apply: (doc, { ids, patch }) => {
    for (const id of ids) {
      const e = doc.entities[id];
      if (e?.kind === 'emitter') applyEmitterPatch(e, patch);
    }
  },
};

/** Applies a preset's params and mode (SPEC §22.3); the palette stays unless `palette` is given. */
export const applyEmitterPreset: Command<{ ids: Id[]; presetId: string; label: string; palette?: PaletteId }> = {
  type: 'emitter/preset',
  label: ({ label }) => `Effect: ${label}`,
  apply: (doc, { ids, presetId, palette }) => {
    for (const id of ids) {
      const e = doc.entities[id];
      if (e?.kind !== 'emitter') continue;
      const values = presetValues(presetId, palette ?? e.params.palette);
      e.presetId = presetId;
      e.params = values.params;
      e.mode = values.mode;
    }
  },
};
