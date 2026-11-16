// Anime settings (ANIME2, SPEC §46.3, §46.4, §46.17): one plain object in `render.anime` (absent = the defaults: the
// "Soft slice of life" values of §46.15). Every field is defaulted by zod, so a partial or older object parses to a
// complete one (no schema bump, §46.0). ANIME2 reads shading (bands, edge, tints, rim) and light (key, ambient,
// practicals); ANIME3 the full shading, light, highlight and colour groups; later batches read outline and motion,
// already defaulted here. Pure, React-free.
import { z } from 'zod';

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const unit = z.number().min(0).max(1);

export const STEP_RATES = ['smooth', 24, 12, 8] as const;
export type StepRate = (typeof STEP_RATES)[number];
const stepRate = z.union([z.literal('smooth'), z.literal(24), z.literal(12), z.literal(8)]);

export const ANIME_BANDS = [2, 3, 4] as const;
export type AnimeBands = (typeof ANIME_BANDS)[number];

export const KEY_MODES = ['camera', 'world', 'scene'] as const;
export type KeyMode = (typeof KEY_MODES)[number];

export const PRACTICAL_MODES = ['off', 'fill', 'banded'] as const;
export type PracticalMode = (typeof PRACTICAL_MODES)[number];

const rim = z.object({
  color: hex.default('#fff4e8'),
  /** Width of the rim band in 1 − N·V (0–1). */
  width: unit.default(0.22),
  strength: z.number().min(0).max(2).default(0.25),
  /** Only on the side the key light reaches. */
  keySide: z.boolean().default(true),
});

const highlights = z.object({
  on: z.boolean().default(true),
  /** Size of the toon highlight spot (0 = none, 1 = the whole lit side). */
  size: unit.default(0.08),
  strength: z.number().min(0).max(2).default(0.5),
  /** ANIME3: the hair's "angel ring" highlight band (off by default). */
  angelRing: z.boolean().default(false),
  /** ANIME3: the eyes' catchlight dot (view space). */
  catchlight: z.boolean().default(true),
});

const shading = z.object({
  bands: z.union([z.literal(2), z.literal(3), z.literal(4)]).default(3),
  /** Band edges in N·L (bands − 1 values, ascending). */
  thresholds: z.array(unit).max(3).default([0.16, 0.48]),
  /** Band brightness (bands values, darkest first). */
  values: z.array(unit).max(4).default([0, 0.62, 1]),
  edgeSoftness: unit.default(0.3),
  shadowTint: hex.default('#a898d0'),
  skinShadowTint: hex.default('#e2a08e'),
  tintStrength: unit.default(0.6),
  /** ANIME3: a soft warm band along the skin's shadow edge (off by default). */
  skinBlush: z.boolean().default(false),
  rim: rim.prefault({}),
  highlights: highlights.prefault({}),
  surfaceDetail: z.boolean().default(false),
});

const ambient = z.object({
  /** Sky and ground follow the background (ANIME14); until then the colours below. */
  match: z.boolean().default(true),
  sky: hex.default('#e9edf6'),
  ground: hex.default('#cdbcab'),
  strength: z.number().min(0).max(3).default(1),
});

const light = z.object({
  keyMode: z.enum(KEY_MODES).default('camera'),
  /** Camera mode: degrees around the shot's up axis from the camera (positive = from the camera's right). */
  azimuthDeg: z.number().min(-180).max(180).default(35),
  elevationDeg: z.number().min(-10).max(90).default(40),
  kelvin: z.number().min(1500).max(12000).default(5600),
  tint: hex.default('#ffffff'),
  intensity: z.number().min(0).max(4).default(1),
  castShadows: z.boolean().default(true),
  shadowSoftness: unit.default(0.3),
  ambient: ambient.prefault({}),
  practicals: z.enum(PRACTICAL_MODES).default('fill'),
  practicalAmount: z.number().min(0).max(2).default(0.35),
});

const edges = z.object({
  scope: z.enum(['room', 'all']).default('room'),
  depth: z.number().min(0).max(4).default(1),
  normal: z.number().min(0).max(4).default(1),
  thicknessPx: z.number().min(0).max(8).default(1.5),
});

const outline = z.object({
  method: z.enum(['hull', 'edges', 'both']).default('both'),
  color: hex.default('#4a3530'),
  colored: z.boolean().default(true),
  thicknessPx: z.number().min(0).max(12).default(2),
  scaleWithDistance: z.boolean().default(true),
  refDistance: z.number().min(0.2).max(50).default(3),
  edges: edges.prefault({}),
});

const motion = z.object({
  animation: stepRate.default(12),
  camera: stepRate.default('smooth'),
  effects: stepRate.default(12),
  alsoInStandard: z.boolean().default(false),
  motionBlur: z.boolean().default(false),
});

const color = z.object({
  saturation: z.number().min(0).max(2).default(1.05),
  contrast: z.number().min(0.5).max(1.5).default(1),
  useCameraLook: z.boolean().default(false),
  flatWalls: z.boolean().default(false),
  windowView: z.enum(['sky', 'painted', 'photo']).default('sky'),
});

export const animeSettingsSchema = z.object({
  look: z.string().min(1).optional(),
  shading: shading.prefault({}),
  light: light.prefault({}),
  outline: outline.prefault({}),
  motion: motion.prefault({}),
  color: color.prefault({}),
});

export type AnimeSettings = z.output<typeof animeSettingsSchema>;
export type AnimeSettingsInput = z.input<typeof animeSettingsSchema>;
export type AnimeShading = AnimeSettings['shading'];
export type AnimeLight = AnimeSettings['light'];

/** The defaults (the "Soft slice of life" look of §46.15). */
export const DEFAULT_ANIME_SETTINGS: Readonly<AnimeSettings> = Object.freeze(animeSettingsSchema.parse({}));

/** A partial change: every group and nested group optional (Properties sliders, `render/setAnime`). */
export type AnimeSettingsPatch = {
  look?: string | null;
  shading?: Partial<Omit<AnimeShading, 'rim' | 'highlights'>> & { rim?: Partial<AnimeShading['rim']>; highlights?: Partial<AnimeShading['highlights']> };
  light?: Partial<Omit<AnimeLight, 'ambient'>> & { ambient?: Partial<AnimeLight['ambient']> };
  outline?: Partial<Omit<AnimeSettings['outline'], 'edges'>> & { edges?: Partial<AnimeSettings['outline']['edges']> };
  motion?: Partial<AnimeSettings['motion']>;
  color?: Partial<AnimeSettings['color']>;
};

/** The complete settings of a stored value (absent or invalid = the defaults; invalid groups fall back one by one). */
export function resolveAnimeSettings(stored: unknown): AnimeSettings {
  if (stored === undefined || stored === null) return structuredClone(DEFAULT_ANIME_SETTINGS) as AnimeSettings;
  const parsed = animeSettingsSchema.safeParse(stored);
  if (parsed.success) return parsed.data;
  // One bad group must not reset the others: keep each group that parses alone.
  const out = structuredClone(DEFAULT_ANIME_SETTINGS) as AnimeSettings;
  const source = typeof stored === 'object' ? (stored as Record<string, unknown>) : {};
  for (const key of ['shading', 'light', 'outline', 'motion', 'color'] as const) {
    const one = animeSettingsSchema.safeParse({ [key]: source[key] });
    if (one.success) (out as Record<string, unknown>)[key] = one.data[key];
  }
  return out;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function merge(base: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    out[key] = isObject(value) && isObject(base[key]) ? merge(base[key] as Record<string, unknown>, value) : value;
  }
  return out;
}

/**
 * Pure: the settings after a patch (deep merge, then parsed: out-of-range values clamp to the schema's defaults per
 * group). Changing bands re-fits thresholds and values to the new count. `look: null` clears the look.
 */
export function applyAnimePatch(current: AnimeSettings, patch: AnimeSettingsPatch): AnimeSettings {
  const { look, ...rest } = patch;
  let merged = merge(current as unknown as Record<string, unknown>, rest as Record<string, unknown>);
  if (look === null) delete merged.look;
  else if (look !== undefined) merged.look = look;
  const bands = patch.shading?.bands;
  if (bands !== undefined && bands !== current.shading.bands) {
    merged = merge(merged, { shading: { thresholds: patch.shading?.thresholds ?? defaultThresholds(bands), values: patch.shading?.values ?? defaultValues(bands) } });
  }
  return resolveAnimeSettings(merged);
}

/** Evenly spread band edges for a band count (3 bands: the defaults). */
export function defaultThresholds(bands: AnimeBands): number[] {
  if (bands === 2) return [0.3];
  if (bands === 3) return [...DEFAULT_ANIME_SETTINGS.shading.thresholds];
  return [0.12, 0.38, 0.66];
}

/** Band brightness for a band count (3 bands: the defaults). */
export function defaultValues(bands: AnimeBands): number[] {
  if (bands === 2) return [0, 1];
  if (bands === 3) return [...DEFAULT_ANIME_SETTINGS.shading.values];
  return [0, 0.45, 0.75, 1];
}

/** The value stored for settings (null = equal to the defaults: nothing stored, the document stays as before). */
export function storedAnimeSettings(settings: AnimeSettings): AnimeSettings | null {
  return JSON.stringify(settings) === JSON.stringify(DEFAULT_ANIME_SETTINGS) ? null : settings;
}
