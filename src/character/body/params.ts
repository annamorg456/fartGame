// Body parameters (SPEC §5.2, §5.4, §40.1): 11 base sliders plus the BODY2 shaping sliders (sliders.ts).
// Bidirectional sliders s ∈ [-1, 1] drive two morph targets, up = max(s, 0) and down = max(-s, 0). Height is a uniform
// scale on the character root and back arch a posture offset (posture.ts), not morphs.
import { type BodyGroup, DEFAULT_SHAPE, SHAPE_SLIDERS, type ShapeKey } from './sliders.ts';

export type Sex = 'female' | 'male';

export interface BodyParams extends Record<ShapeKey, number> {
  /** Uniform scale of the whole character, 0.88–1.12 (§5.4). */
  height: number;
  weight: number;
  muscle: number;
  shoulders: number;
  waist: number;
  hips: number;
  chest: number;
  legLength: number;
  armThickness: number;
  legThickness: number;
  /** 0 … AGE_MAX = 20 … 26 years (follow-up #31; the scale still runs 0.25 = 25, 1 = 60 for old files, clamped). */
  age: number;
}

export type BodyKey = keyof BodyParams;

export interface BodySlider {
  key: BodyKey;
  label: string;
  /** Body tab group (BODY2). */
  group: BodyGroup;
  min: number;
  max: number;
  /** Morph targets driven by the slider: [up, down] for bidirectional sliders; none for height. */
  targets?: readonly [string, string];
  ends: [string, string];
}

export const HEIGHT_RANGE = [0.88, 1.12] as const;
export const AGE_BASE = 0.25;
/** Follow-up #31: every character is 20 to 26: the age look stops here (about 26). Older values are clamped. */
export const AGE_MAX = 0.27;

export const BODY_SLIDERS: readonly BodySlider[] = [
  { key: 'height', label: 'Height', group: 'general', min: HEIGHT_RANGE[0], max: HEIGHT_RANGE[1], ends: ['Shorter', 'Taller'] },
  { key: 'weight', label: 'Weight', group: 'general', min: -1, max: 1, targets: ['weight_up', 'weight_down'], ends: ['Slim', 'Heavy'] },
  { key: 'muscle', label: 'Muscle', group: 'general', min: -1, max: 1, targets: ['muscle_up', 'muscle_down'], ends: ['Soft', 'Toned'] },
  { key: 'age', label: 'Age look', group: 'general', min: 0, max: AGE_MAX, ends: ['20', '26'] },
  { key: 'shoulders', label: 'Shoulders', group: 'upper', min: -1, max: 1, targets: ['shoulders_wide', 'shoulders_narrow'], ends: ['Narrow', 'Wide'] },
  { key: 'chest', label: 'Chest', group: 'upper', min: -1, max: 1, targets: ['chest_up', 'chest_down'], ends: ['Smaller', 'Larger'] },
  { key: 'waist', label: 'Waist', group: 'upper', min: -1, max: 1, targets: ['waist_wide', 'waist_narrow'], ends: ['Narrow', 'Wide'] },
  { key: 'armThickness', label: 'Arms', group: 'upper', min: -1, max: 1, targets: ['arms_thick', 'arms_thin'], ends: ['Thin', 'Thick'] },
  { key: 'hips', label: 'Hips', group: 'hips', min: -1, max: 1, targets: ['hips_wide', 'hips_narrow'], ends: ['Narrow', 'Wide'] },
  { key: 'legLength', label: 'Leg length', group: 'hips', min: -1, max: 1, targets: ['legs_long', 'legs_short'], ends: ['Shorter', 'Longer'] },
  { key: 'legThickness', label: 'Legs', group: 'hips', min: -1, max: 1, targets: ['legs_thick', 'legs_thin'], ends: ['Thin', 'Thick'] },
  ...SHAPE_SLIDERS,
];

/** Every morph target name a body slider can drive (20 + 36 BODY2, §5.2, §40.1). */
export const BODY_MORPHS: readonly string[] = [
  ...BODY_SLIDERS.flatMap((s) => (s.targets ? [...s.targets] : [])),
  'age_young', 'age_old',
];

export const DEFAULT_BODY: Readonly<BodyParams> = {
  height: 1, weight: 0, muscle: 0, shoulders: 0, waist: 0, hips: 0, chest: 0, legLength: 0, armThickness: 0,
  legThickness: 0, age: AGE_BASE, ...DEFAULT_SHAPE,
};

/** Base heights shown in the UI before morphs (SPEC §5.2); the runtime uses the measured asset height. */
export const BASE_HEIGHT_CM: Record<Sex, number> = { female: 165, male: 178 };

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : 0));

/** Clamps every value into its slider range (file input, scripted edits). */
export function clampBody(body: BodyParams): BodyParams {
  const out = { ...body };
  for (const s of BODY_SLIDERS) out[s.key] = clamp(body[s.key], s.min, s.max);
  return out;
}

/** Morph influences for a body: every body morph gets a value (0 when unused), so changes always overwrite. */
export function bodyInfluences(body: BodyParams): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries(BODY_MORPHS.map((m) => [m, 0]));
  for (const s of BODY_SLIDERS) {
    if (!s.targets) continue;
    const v = clamp(body[s.key], -1, 1);
    out[s.targets[0]] = Math.max(v, 0);
    out[s.targets[1]] = Math.max(-v, 0);
  }
  const age = clamp(body.age, 0, AGE_MAX);
  out.age_young = age < AGE_BASE ? (AGE_BASE - age) / AGE_BASE : 0;
  out.age_old = age > AGE_BASE ? (age - AGE_BASE) / (1 - AGE_BASE) : 0;
  return out;
}

/** Approximate age in years shown next to the age slider (0 → 20, 0.25 → 25, 1 → 60). */
export function ageYears(age: number): number {
  const a = clamp(age, 0, 1);
  return Math.round(a <= AGE_BASE ? 20 + (a / AGE_BASE) * 5 : 25 + ((a - AGE_BASE) / (1 - AGE_BASE)) * 35);
}
