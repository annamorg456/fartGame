// BODY2 (SPEC §40.1): glute, back, hip and leg shaping sliders, the Body tab groups and the glute shape presets.
// Every new slider defaults to 0 = the BODY1 shape, so projects and presets made before BODY2 look the same. Back arch
// is posture, not a morph (posture.ts); Torso length is the only new slider that moves joints (§5.3).
import type { BodyKey, BodyParams, BodySlider } from './params.ts';

export type BodyGroup = 'general' | 'upper' | 'back' | 'hips';

export const BODY_GROUPS: ReadonlyArray<{ id: BodyGroup; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'upper', label: 'Upper body' },
  { id: 'back', label: 'Back & glutes' },
  { id: 'hips', label: 'Hips & legs' },
];

/** The BODY2 keys of BodyParams (all −1 … 1, default 0). */
export type ShapeKey =
  | 'gluteSize' | 'gluteLift' | 'gluteProjection' | 'gluteWidth' | 'gluteRoundness' | 'gluteUpper' | 'gluteLower'
  | 'gluteFirmness' | 'backArch' | 'backWidth' | 'backDefinition' | 'shoulderBlades' | 'trapezius' | 'loveHandles'
  | 'torsoLength' | 'hipDips' | 'outerThigh' | 'innerThigh' | 'calves';

const s = (key: ShapeKey, label: string, group: BodyGroup, targets: readonly [string, string] | undefined, ends: [string, string]): BodySlider =>
  targets ? { key, label, group, min: -1, max: 1, targets, ends } : { key, label, group, min: -1, max: 1, ends };

/** BODY2 sliders in panel order: [up, down] targets are baked per sex in config/morphs.json. */
export const SHAPE_SLIDERS: readonly BodySlider[] = [
  s('gluteSize', 'Glute size', 'back', ['glutes_big', 'glutes_small'], ['Smaller', 'Bigger']),
  s('gluteLift', 'Glute lift', 'back', ['glutes_lift', 'glutes_low'], ['Low', 'Lifted']),
  s('gluteProjection', 'Projection', 'back', ['glutes_out', 'glutes_flat'], ['Flatter', 'Sticks out']),
  s('gluteWidth', 'Glute width', 'back', ['glutes_wide', 'glutes_narrow'], ['Narrow', 'Wide']),
  s('gluteRoundness', 'Roundness', 'back', ['glutes_round', 'glutes_square'], ['Square', 'Round']),
  s('gluteUpper', 'Upper fullness', 'back', ['glutes_upper_full', 'glutes_upper_flat'], ['Flat', 'Full']),
  s('gluteLower', 'Lower fullness', 'back', ['glutes_lower_full', 'glutes_lower_flat'], ['Flat', 'Full']),
  s('gluteFirmness', 'Firmness', 'back', ['glutes_firm', 'glutes_soft'], ['Soft', 'Firm']),
  s('backArch', 'Back arch', 'back', undefined, ['Flat', 'Arched']),
  s('backWidth', 'Upper back width', 'back', ['back_wide', 'back_narrow'], ['Narrow', 'V-taper']),
  s('backDefinition', 'Back definition', 'back', ['back_defined', 'back_smooth'], ['Smooth', 'Defined']),
  s('shoulderBlades', 'Shoulder blades', 'back', ['blades_out', 'blades_flat'], ['Flat', 'Pronounced']),
  s('trapezius', 'Trapezius', 'back', ['traps_up', 'traps_down'], ['Low', 'High']),
  s('loveHandles', 'Love handles', 'back', ['love_handles_more', 'love_handles_less'], ['Less', 'More']),
  s('torsoLength', 'Torso length', 'back', ['torso_long', 'torso_short'], ['Shorter', 'Longer']),
  s('hipDips', 'Hip dips', 'hips', ['hip_dips_deep', 'hip_dips_filled'], ['Filled', 'Deeper']),
  s('outerThigh', 'Outer thigh', 'hips', ['thigh_outer_full', 'thigh_outer_slim'], ['Slimmer', 'Fuller']),
  s('innerThigh', 'Inner thigh', 'hips', ['thigh_inner_full', 'thigh_inner_slim'], ['Slimmer', 'Fuller']),
  s('calves', 'Calves', 'hips', ['calves_big', 'calves_small'], ['Smaller', 'Bigger']),
];

export const SHAPE_KEYS: readonly ShapeKey[] = SHAPE_SLIDERS.map((x) => x.key as ShapeKey);

export const DEFAULT_SHAPE: Readonly<Record<ShapeKey, number>> = Object.fromEntries(SHAPE_KEYS.map((k) => [k, 0])) as Record<ShapeKey, number>;

export type GluteKey = Extract<ShapeKey, `glute${string}`>;

export const GLUTE_KEYS: readonly GluteKey[] = [
  'gluteSize', 'gluteLift', 'gluteProjection', 'gluteWidth', 'gluteRoundness', 'gluteUpper', 'gluteLower', 'gluteFirmness',
];

export type GlutePresetId = 'round' | 'heart' | 'square' | 'inverted-v' | 'bubble' | 'athletic';

/** Glute shape presets (SPEC §40.1): plain slider value sets; sliders not listed are 0. */
export const GLUTE_PRESETS: ReadonlyArray<{ id: GlutePresetId; label: string; values: Partial<Record<GluteKey, number>> }> = [
  { id: 'round', label: 'Round', values: { gluteRoundness: 0.8, gluteUpper: 0.4, gluteLower: 0.4, gluteProjection: 0.3, gluteSize: 0.2 } },
  { id: 'heart', label: 'Heart', values: { gluteLower: 0.7, gluteWidth: 0.4, gluteRoundness: 0.3, gluteUpper: -0.1, gluteLift: 0.1 } },
  { id: 'square', label: 'Square', values: { gluteRoundness: -0.8, gluteWidth: 0.3, gluteLower: -0.2, gluteProjection: -0.2 } },
  { id: 'inverted-v', label: 'Inverted-V', values: { gluteUpper: 0.6, gluteLower: -0.6, gluteLift: -0.3, gluteWidth: -0.2, gluteRoundness: -0.2 } },
  { id: 'bubble', label: 'Bubble', values: { gluteProjection: 0.8, gluteRoundness: 0.6, gluteLift: 0.6, gluteSize: 0.4, gluteFirmness: 0.5, gluteUpper: 0.3 } },
  { id: 'athletic', label: 'Athletic', values: { gluteFirmness: 0.8, gluteLift: 0.5, gluteProjection: 0.4, gluteRoundness: 0.2, gluteSize: 0.1, gluteWidth: -0.1 } },
];

/** Every glute slider value a preset sets (the ones it does not list go back to 0). */
export function glutePresetValues(id: GlutePresetId): Record<GluteKey, number> {
  const preset = GLUTE_PRESETS.find((p) => p.id === id);
  const out = Object.fromEntries(GLUTE_KEYS.map((k) => [k, 0])) as Record<GluteKey, number>;
  if (preset) for (const [k, v] of Object.entries(preset.values) as Array<[GluteKey, number]>) out[k] = v;
  return out;
}

/** The preset whose values the body's glute sliders match (within 0.005), or null (chip highlight). */
export function matchingGlutePreset(body: Readonly<Partial<Record<BodyKey, number>>>): GlutePresetId | null {
  for (const preset of GLUTE_PRESETS) {
    const values = glutePresetValues(preset.id);
    if (GLUTE_KEYS.every((k) => Math.abs((body[k] ?? 0) - values[k]) < 0.005)) return preset.id;
  }
  return null;
}

/**
 * FLESH1 hook (SPEC §39.2, §40.1): soft-tissue strength of the glute region, 1 at the default, 1.5 fully soft,
 * 0.5 fully firm.
 */
export function gluteSoftTissue(body: Readonly<Pick<BodyParams, 'gluteFirmness'>>): number {
  const v = Number.isFinite(body.gluteFirmness) ? Math.min(1, Math.max(-1, body.gluteFirmness)) : 0;
  return 1 - 0.5 * v;
}
