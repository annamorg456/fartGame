// Emitter parameters (SPEC §22.2–§22.3): one flat record of numbers plus the effect, palette and emission axis, so
// the panel, the commands and the timeline treat every value the same way (each one editable, the numbers keyable).
// Effects: puffs (instanced soft quads), stinkLines (wavy ribbons) and fog (animated scene fog plus a few huge puffs).
// HAIR1 (SPEC §42): wind draws nothing; it blows hair (speed = strength, turbulence = gustiness, spread = reach).
// P5 (SPEC §22.4d): wisp is the lingering thread of smoke from the fart source (presets/lingeringWisp.ts).

import type { EmissionCurve } from './envelope.ts';
import type { FartShape } from './shape.ts';

export type Vec3 = [number, number, number];

export const EMITTER_EFFECTS = ['puffs', 'stinkLines', 'fog', 'wind', 'wisp'] as const;
export type EmitterEffect = (typeof EMITTER_EFFECTS)[number];

export const PALETTE_IDS = ['green', 'brown', 'mix', 'fresh'] as const;
export type PaletteId = (typeof PALETTE_IDS)[number];
export const PALETTE_LABELS: Readonly<Record<PaletteId, string>> = { green: 'Green', brown: 'Brown', mix: 'Mix', fresh: 'Fresh (white-blue)' };

/** P6: `curve` = a timed fart's intensity curve (derived from the shape at runtime, never stored; absent = steady). */
export type EmissionMode = { type: 'burst' } | { type: 'continuous'; rate: number; duration: number; curve?: EmissionCurve };

export interface EmitterParams {
  effect: EmitterEffect;
  palette: PaletteId;
  /** Emission axis in the emitter's space (normalized when used). Characters face +Z, so "behind" is −Z. */
  direction: Vec3;
  /** Burst: particles (puffs, fog) or ribbons (stink lines). Continuous puffs use the mode's rate instead. */
  count: number;
  lifetimeMin: number;
  lifetimeMax: number;
  /** Meters; stink lines: ribbon width (start) and height (end). */
  sizeStart: number;
  sizeEnd: number;
  sizeJitter: number;
  opacity: number;
  /** Fractions of the lifetime. */
  fadeIn: number;
  fadeOut: number;
  /** m/s; stink lines: rise speed. */
  speed: number;
  speedJitter: number;
  /** Half angle of the emission cone, degrees. */
  cone: number;
  /** Spawn radius, meters. */
  spread: number;
  /** m/s², along −Y; negative = rising smoke. */
  gravity: number;
  /** 1/s. */
  drag: number;
  /** Meters of displacement (grows with age); stink lines: wobble amplitude. */
  turbulence: number;
  /** Hz; stink lines: wobble frequency. */
  turbulenceFreq: number;
  /** rad/s, randomized per particle. */
  spin: number;
  /** Fog effect: peak scene fog density (FogExp2). */
  fogDensity: number;
}

export type NumericParamKey = {
  [K in keyof EmitterParams]: EmitterParams[K] extends number ? K : never
}[keyof EmitterParams];

export interface ParamDef {
  key: NumericParamKey;
  label: string;
  min: number;
  max: number;
  step: number;
  unit: string;
  /** Changing it rebuilds the particle buffers (the rest are shader uniforms). */
  rebuild: boolean;
}

/** Budget (SPEC §22.1): per emitter and in total. */
export const MAX_PER_EMITTER = 2000;
export const MAX_ACTIVE_TOTAL = 15000;
export const MAX_STINK_LINES = 8;
export const RATE_RANGE = [0.1, 500] as const;
export const DURATION_RANGE = [0.05, 60] as const;

export const PARAM_DEFS: readonly ParamDef[] = [
  { key: 'count', label: 'Count', min: 1, max: MAX_PER_EMITTER, step: 1, unit: '', rebuild: true },
  { key: 'lifetimeMin', label: 'Lifetime min', min: 0.1, max: 30, step: 0.05, unit: 's', rebuild: true },
  { key: 'lifetimeMax', label: 'Lifetime max', min: 0.1, max: 30, step: 0.05, unit: 's', rebuild: true },
  { key: 'sizeStart', label: 'Start size', min: 0.005, max: 5, step: 0.005, unit: 'm', rebuild: true },
  { key: 'sizeEnd', label: 'End size', min: 0.005, max: 8, step: 0.005, unit: 'm', rebuild: true },
  { key: 'sizeJitter', label: 'Size variation', min: 0, max: 1, step: 0.01, unit: '', rebuild: true },
  { key: 'opacity', label: 'Opacity', min: 0, max: 1, step: 0.01, unit: '', rebuild: false },
  { key: 'fadeIn', label: 'Fade in', min: 0, max: 1, step: 0.01, unit: '', rebuild: false },
  { key: 'fadeOut', label: 'Fade out', min: 0, max: 1, step: 0.01, unit: '', rebuild: false },
  { key: 'speed', label: 'Speed', min: 0, max: 5, step: 0.01, unit: 'm/s', rebuild: true },
  { key: 'speedJitter', label: 'Speed variation', min: 0, max: 1, step: 0.01, unit: '', rebuild: true },
  { key: 'cone', label: 'Cone', min: 0, max: 180, step: 1, unit: '°', rebuild: true },
  { key: 'spread', label: 'Spread', min: 0, max: 5, step: 0.01, unit: 'm', rebuild: true },
  { key: 'gravity', label: 'Gravity', min: -2, max: 2, step: 0.005, unit: 'm/s²', rebuild: false },
  { key: 'drag', label: 'Drag', min: 0, max: 10, step: 0.05, unit: '1/s', rebuild: false },
  { key: 'turbulence', label: 'Turbulence', min: 0, max: 2, step: 0.005, unit: 'm', rebuild: false },
  { key: 'turbulenceFreq', label: 'Turbulence speed', min: 0, max: 5, step: 0.05, unit: 'Hz', rebuild: false },
  { key: 'spin', label: 'Spin', min: -3, max: 3, step: 0.05, unit: 'rad/s', rebuild: true },
  { key: 'fogDensity', label: 'Fog density', min: 0, max: 0.5, step: 0.005, unit: '', rebuild: false },
];

/** The params each effect uses, with labels where an effect reads a value differently. */
export const EFFECT_PARAMS: Readonly<Record<EmitterEffect, ReadonlyArray<{ key: NumericParamKey; label?: string; max?: number }>>> = {
  puffs: [
    { key: 'count' }, { key: 'lifetimeMin' }, { key: 'lifetimeMax' }, { key: 'sizeStart' }, { key: 'sizeEnd' },
    { key: 'sizeJitter' }, { key: 'opacity' }, { key: 'fadeIn' }, { key: 'fadeOut' }, { key: 'speed' },
    { key: 'speedJitter' }, { key: 'cone' }, { key: 'spread' }, { key: 'gravity' }, { key: 'drag' },
    { key: 'turbulence' }, { key: 'turbulenceFreq' }, { key: 'spin' },
  ],
  stinkLines: [
    { key: 'count', label: 'Lines', max: MAX_STINK_LINES }, { key: 'lifetimeMin', label: 'Cycle min' },
    { key: 'lifetimeMax', label: 'Cycle max' }, { key: 'sizeStart', label: 'Line width' },
    { key: 'sizeEnd', label: 'Line height' }, { key: 'opacity' }, { key: 'fadeIn' }, { key: 'fadeOut' },
    { key: 'speed', label: 'Rise speed' }, { key: 'spread', label: 'Spread radius' },
    { key: 'turbulence', label: 'Wobble' }, { key: 'turbulenceFreq', label: 'Wobble speed' },
  ],
  fog: [
    { key: 'fogDensity' }, { key: 'count', label: 'Big puffs', max: 64 }, { key: 'lifetimeMin' }, { key: 'lifetimeMax' },
    { key: 'sizeStart' }, { key: 'sizeEnd' }, { key: 'opacity' }, { key: 'fadeIn' }, { key: 'fadeOut' },
    { key: 'speed' }, { key: 'spread' }, { key: 'gravity' }, { key: 'drag' }, { key: 'turbulence' },
    { key: 'turbulenceFreq' }, { key: 'spin' },
  ],
  wisp: [
    { key: 'opacity', label: 'Strength (opacity)' }, { key: 'count' }, { key: 'lifetimeMin' }, { key: 'lifetimeMax' },
    { key: 'sizeStart', label: 'Thickness start' }, { key: 'sizeEnd', label: 'Thickness end' }, { key: 'sizeJitter' },
    { key: 'fadeIn' }, { key: 'fadeOut' }, { key: 'speed', label: 'Push' }, { key: 'cone' }, { key: 'spread' },
    { key: 'gravity', label: 'Rise (negative = up)' }, { key: 'drag' }, { key: 'turbulence', label: 'Curl', max: 0.3 },
    { key: 'turbulenceFreq', label: 'Curl speed' },
  ],
  wind: [
    { key: 'speed', label: 'Wind strength' }, { key: 'turbulence', label: 'Gustiness', max: 1 },
    { key: 'turbulenceFreq', label: 'Gust speed' }, { key: 'spread', label: 'Reach (0 = everywhere)' },
  ],
};

export function paramDef(key: NumericParamKey): ParamDef {
  const def = PARAM_DEFS.find((d) => d.key === key);
  if (!def) throw new Error(`Unknown emitter param ${key}`);
  return def;
}

export const NUMERIC_PARAM_KEYS: readonly NumericParamKey[] = PARAM_DEFS.map((d) => d.key);

const clamp = (v: number, min: number, max: number): number => (Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min);

/** A value clamped to its range (count rounded). */
export function clampParam(key: NumericParamKey, value: number): number {
  const def = paramDef(key);
  const v = clamp(value, def.min, def.max);
  return key === 'count' ? Math.round(v) : v;
}

/** Cleans a full parameter set: every number in range, lifetime min ≤ max, a usable axis. */
export function sanitizeParams(params: EmitterParams): EmitterParams {
  const out = { ...params, direction: [...params.direction] as Vec3 };
  for (const key of NUMERIC_PARAM_KEYS) out[key] = clampParam(key, params[key]);
  if (out.lifetimeMin > out.lifetimeMax) out.lifetimeMin = out.lifetimeMax;
  if (out.effect === 'stinkLines') out.count = Math.min(out.count, MAX_STINK_LINES);
  const len = Math.hypot(...out.direction);
  if (!Number.isFinite(len) || len < 1e-6) out.direction = [0, 1, 0];
  return out;
}

export function sanitizeMode(mode: EmissionMode): EmissionMode {
  if (mode.type === 'burst') return { type: 'burst' };
  return {
    type: 'continuous',
    rate: clamp(mode.rate, RATE_RANGE[0], RATE_RANGE[1]),
    duration: clamp(mode.duration, DURATION_RANGE[0], DURATION_RANGE[1]),
  };
}

/** What the engine evaluates: an emitter's (or a transient event's) params, mode, start, seed and size. */
export interface EmitterSpec {
  params: EmitterParams;
  mode: EmissionMode;
  /** Scene time of the emission start, seconds. */
  start: number;
  seed: number;
  /** Event size (SPEC §22.2): scales sizes, spread and speed. */
  sizeScale: number;
  /** P6 (§22.6): a custom start/end color pair (hex sRGB) instead of the palette. */
  colors?: readonly [string, string];
  /** P6: the room floor (world Y) the puffs stay above; absent = no clamp. */
  floor?: number;
  /** Follow-up #42: × the self-lit color (the fart's Intensity slider); absent = 1. */
  intensity?: number;
}

/** Where an emitter is (SPEC §22.2): in the world (its transform), on a character's bone, or on a prop's socket. */
export type EmitterAttach =
  | { type: 'world' }
  | { type: 'bone'; characterId: string; bone: string; offset: Vec3 }
  | { type: 'prop'; propId: string; socket: string };

/** The emitter-specific fields of an emitter entity. */
export interface EmitterFields {
  presetId: string;
  params: EmitterParams;
  mode: EmissionMode;
  attach: EmitterAttach;
  seed: number;
  /** P1: scene time the emission starts, seconds (the SPEC sketch had no start; events bring their own). */
  start: number;
  /** P6 (§22.6): the shape of a placed fart effect over its params (absent = neutral; includes the size). */
  shape?: FartShape;
}
