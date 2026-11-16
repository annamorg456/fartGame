// Garment looks (SPEC §6.5): main and secondary color, pattern with scale and rotation, fabric preset; SWIM1 (§40.3)
// adds the trim / ties / hardware zone colors, the hardware finish and an imported image (swimLook.ts). Plain data and
// pure functions (unit-tested in garmentLook.test.ts); garmentMaterial.ts turns a resolved look into a three.js
// material. A look stored in the document only holds what the user changed; everything else comes from the garment's
// manifest slot (default color, fabric, pattern), so matching outfits resolve to the same key and share one material.
import {
  cleanLookImage, HARDWARE_PRESETS, type HardwareFinish, imageKey, isHardwareFinish, type LookImage, normalizeDeg,
} from './swimLook.ts';

/** B8 fabrics plus the SWIM1 swim fabrics (§40.3). */
export const FABRICS = [
  'cotton', 'jersey', 'denim', 'leather', 'satin', 'wool', 'lycra',
  'lycra_shiny', 'wet_look', 'ribbed', 'metallic', 'velvet', 'crinkle',
] as const;
export type FabricId = (typeof FABRICS)[number];

/** The fabrics the regular Look editor offers (B8). */
export const CLASSIC_FABRICS = ['cotton', 'jersey', 'denim', 'leather', 'satin', 'wool', 'lycra'] as const satisfies readonly FabricId[];
/** The fabrics the swimwear Look editor offers (SWIM1). */
export const SWIM_FABRICS = ['lycra', 'lycra_shiny', 'wet_look', 'ribbed', 'metallic', 'velvet', 'crinkle'] as const satisfies readonly FabricId[];

/** B8 patterns plus the SWIM1 swim prints (self-generated masks, pipeline `swim-prints`). */
export const PATTERNS = [
  'plain', 'stripes', 'plaid', 'dots', 'denim', 'knit', 'floral',
  'tropical', 'leopard', 'zebra', 'tiedye', 'gingham', 'checker', 'colorblock', 'ombre', 'camo', 'hearts', 'cherries',
] as const;
export type PatternId = (typeof PATTERNS)[number];

/** Pattern order of the swimwear Look editor (polka and stripes first, like a swim catalog). */
export const SWIM_PATTERNS = [
  'plain', 'dots', 'stripes', 'tropical', 'floral', 'leopard', 'zebra', 'tiedye', 'gingham', 'checker', 'colorblock', 'ombre',
  'camo', 'hearts', 'cherries', 'plaid', 'knit', 'denim',
] as const satisfies readonly PatternId[];

export const PATTERN_SCALE_MIN = 0.25;
export const PATTERN_SCALE_MAX = 4;

/** What a document stores per worn garment (every field optional: missing = the garment's default). */
export interface GarmentLook {
  color?: string;
  secondary?: string;
  pattern?: PatternId;
  patternScale?: number;
  /** SWIM1: degrees (every pattern). */
  patternRotation?: number;
  fabric?: FabricId;
  /** SWIM1 zone colors (missing = the zone looks like the fabric; hardware: the finish's color). */
  trim?: string;
  ties?: string;
  hardware?: string;
  hardwareFinish?: HardwareFinish;
  /** SWIM1: an imported image, tiled or placed as a print. */
  image?: LookImage;
}

export interface ResolvedLook {
  color: string;
  secondary: string;
  pattern: PatternId;
  patternScale: number;
  patternRotation: number;
  fabric: FabricId;
  /** Trim (hem bands) and ties colors; null = like the fabric (main color, pattern, image). */
  trim: string | null;
  ties: string | null;
  /** Hardware color (the finish's color unless overridden). */
  hardware: string;
  hardwareFinish: HardwareFinish;
  image: LookImage | null;
}

/** The manifest slot fields a look falls back to (`pattern` is any string; unknown ids resolve to plain). */
export interface LookDefaults {
  color: string;
  fabric?: FabricId;
  pattern?: string;
}

export const DEFAULT_SECONDARY = '#f2f0ea';
export const DEFAULT_FINISH: HardwareFinish = 'gold';

export const FABRIC_LABELS: Record<FabricId, string> = {
  cotton: 'Matte cotton', jersey: 'Jersey / knit', denim: 'Denim', leather: 'Leather', satin: 'Satin / shiny', wool: 'Wool',
  lycra: 'Lycra / stretch', lycra_shiny: 'Shiny lycra', wet_look: 'Wet look', ribbed: 'Ribbed', metallic: 'Metallic',
  velvet: 'Velvet', crinkle: 'Crinkle',
};

/** Labels in the swimwear Look editor (plain lycra reads as the matte one there). */
export const SWIM_FABRIC_LABELS: Record<FabricId, string> = { ...FABRIC_LABELS, lycra: 'Matte lycra' };

export const PATTERN_LABELS: Record<PatternId, string> = {
  plain: 'Plain', stripes: 'Stripes', plaid: 'Plaid', dots: 'Polka dots', denim: 'Denim', knit: 'Knit', floral: 'Floral',
  tropical: 'Tropical leaves', leopard: 'Leopard', zebra: 'Zebra', tiedye: 'Tie-dye', gingham: 'Gingham', checker: 'Checker',
  colorblock: 'Color-block', ombre: 'Ombré', camo: 'Camo', hearts: 'Hearts', cherries: 'Cherries',
};

/**
 * Fabric presets on MeshPhysicalMaterial: sheen for cloth, clearcoat for leather and shiny fabrics, a little
 * metalness for metallic swim fabric. `normalScale` scales the garment's own normal map (and the denim weave's).
 */
export interface FabricPreset {
  roughness: number;
  sheen: number;
  sheenRoughness: number;
  clearcoat: number;
  clearcoatRoughness: number;
  specularIntensity: number;
  normalScale: number;
  metalness?: number;
}

const p = (roughness: number, sheen: number, sheenRoughness: number, clearcoat: number, clearcoatRoughness: number,
  specularIntensity: number, normalScale: number, metalness?: number): FabricPreset =>
  ({ roughness, sheen, sheenRoughness, clearcoat, clearcoatRoughness, specularIntensity, normalScale, ...(metalness ? { metalness } : {}) });

export const FABRIC_PRESETS: Record<FabricId, FabricPreset> = {
  cotton: p(0.92, 0.25, 0.85, 0, 0, 0.3, 1),
  jersey: p(0.85, 0.55, 0.5, 0, 0, 0.4, 0.8),
  denim: p(0.96, 0.2, 0.9, 0, 0, 0.25, 1.2),
  leather: p(0.42, 0, 0.5, 0.45, 0.3, 0.65, 0.6),
  satin: p(0.28, 1, 0.22, 0.3, 0.15, 0.9, 0.4),
  wool: p(1, 0.8, 0.95, 0, 0, 0.2, 1),
  lycra: p(0.6, 0.6, 0.35, 0, 0, 0.55, 0.6),
  lycra_shiny: p(0.32, 0.85, 0.25, 0.2, 0.2, 0.8, 0.5),
  wet_look: p(0.14, 0.3, 0.2, 1, 0.06, 1, 0.3),
  ribbed: p(0.78, 0.5, 0.45, 0, 0, 0.45, 1),
  metallic: p(0.3, 0.4, 0.3, 0.25, 0.2, 1, 0.5, 0.55),
  velvet: p(0.95, 1, 0.65, 0, 0, 0.25, 0.8),
  crinkle: p(0.7, 0.45, 0.4, 0, 0, 0.5, 1.2),
};

/**
 * CLOTH1: the tiling weave (pipeline `fabric-maps`, manifest `texture.weave_<id>`) of each fabric preset and its
 * strength. Its normal map perturbs the garment's own normal map at real-world scale.
 */
export const FABRIC_WEAVES: Record<FabricId, { weave: string; strength: number }> = {
  cotton: { weave: 'cotton', strength: 1 }, jersey: { weave: 'jersey', strength: 1 }, denim: { weave: 'denim', strength: 1.1 },
  leather: { weave: 'leather', strength: 0.8 }, satin: { weave: 'satin', strength: 0.7 }, wool: { weave: 'wool', strength: 1 },
  lycra: { weave: 'lycra', strength: 0.8 }, lycra_shiny: { weave: 'lycra', strength: 0.6 }, wet_look: { weave: 'lycra', strength: 0.35 },
  ribbed: { weave: 'ribbed', strength: 1 }, metallic: { weave: 'lycra', strength: 0.5 }, velvet: { weave: 'velvet', strength: 0.9 },
  crinkle: { weave: 'crinkle', strength: 1 },
};

const HEX = /^#[0-9a-fA-F]{6}$/;
const isHex = (v: unknown): v is string => typeof v === 'string' && HEX.test(v);
const isFabric = (v: unknown): v is FabricId => typeof v === 'string' && (FABRICS as readonly string[]).includes(v);
export const isPattern = (v: unknown): v is PatternId => typeof v === 'string' && (PATTERNS as readonly string[]).includes(v);

export const clampScale = (v: number): number =>
  (Number.isFinite(v) ? Math.min(PATTERN_SCALE_MAX, Math.max(PATTERN_SCALE_MIN, v)) : 1);

/** The full look of a garment: the stored overrides over the slot defaults. */
export function resolveLook(look: GarmentLook | undefined, defaults: LookDefaults): ResolvedLook {
  const finish = isHardwareFinish(look?.hardwareFinish) ? look.hardwareFinish : DEFAULT_FINISH;
  return {
    color: isHex(look?.color) ? look.color.toLowerCase() : defaults.color.toLowerCase(),
    secondary: isHex(look?.secondary) ? look.secondary.toLowerCase() : DEFAULT_SECONDARY,
    pattern: isPattern(look?.pattern) ? look.pattern : isPattern(defaults.pattern) ? defaults.pattern : 'plain',
    patternScale: look?.patternScale === undefined ? 1 : clampScale(look.patternScale),
    patternRotation: normalizeDeg(look?.patternRotation ?? 0),
    fabric: isFabric(look?.fabric) ? look.fabric : isFabric(defaults.fabric) ? defaults.fabric : 'cotton',
    trim: isHex(look?.trim) ? look.trim.toLowerCase() : null,
    ties: isHex(look?.ties) ? look.ties.toLowerCase() : null,
    hardware: isHex(look?.hardware) ? look.hardware.toLowerCase() : HARDWARE_PRESETS[finish].color,
    hardwareFinish: finish,
    image: cleanLookImage(look?.image),
  };
}

/**
 * Cache key of a resolved look (equal looks share materials): every field that changes the material. Plain looks
 * ignore the secondary color, the scale and the rotation.
 */
export function lookKey(look: ResolvedLook): string {
  const base = look.pattern === 'plain'
    ? `${look.color}|plain|${look.fabric}`
    : `${look.color}|${look.secondary}|${look.pattern}|${look.patternScale.toFixed(3)}|${look.fabric}|r${look.patternRotation.toFixed(1)}`;
  return `${base}|${look.trim ?? '-'}|${look.ties ?? '-'}|${look.hardware}|${look.hardwareFinish}|${imageKey(look.image)}`;
}

type Patch = { [K in keyof GarmentLook]?: GarmentLook[K] | null };

function patchHex(next: GarmentLook, key: 'color' | 'secondary' | 'trim' | 'ties' | 'hardware', value: string | null | undefined): void {
  if (value === null) delete next[key];
  else if (isHex(value)) next[key] = value.toLowerCase();
}

/**
 * Applies a patch to a stored look with validation (invalid colors and unknown ids are ignored, the scale is
 * clamped, rotations wrap). `null` removes an override. Returns undefined when nothing is overridden any more.
 */
export function patchLook(look: GarmentLook | undefined, patch: Patch): GarmentLook | undefined {
  const next: GarmentLook = { ...(look ?? {}) };
  for (const key of ['color', 'secondary', 'trim', 'ties', 'hardware'] as const) patchHex(next, key, patch[key]);
  if (patch.pattern === null) delete next.pattern;
  else if (isPattern(patch.pattern)) next.pattern = patch.pattern;
  if (patch.patternScale === null) delete next.patternScale;
  else if (typeof patch.patternScale === 'number' && Number.isFinite(patch.patternScale)) next.patternScale = clampScale(patch.patternScale);
  if (patch.patternRotation === null) delete next.patternRotation;
  else if (typeof patch.patternRotation === 'number' && Number.isFinite(patch.patternRotation)) {
    const deg = normalizeDeg(patch.patternRotation);
    if (deg === 0) delete next.patternRotation;
    else next.patternRotation = deg;
  }
  if (patch.fabric === null) delete next.fabric;
  else if (isFabric(patch.fabric)) next.fabric = patch.fabric;
  if (patch.hardwareFinish === null) delete next.hardwareFinish;
  else if (isHardwareFinish(patch.hardwareFinish)) next.hardwareFinish = patch.hardwareFinish;
  if (patch.image === null) delete next.image;
  else if (patch.image !== undefined) {
    const image = cleanLookImage(patch.image);
    if (image) next.image = image;
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

/** Fallback UV density (UV units per metre) when the manifest has none: a typical MakeHuman garment layout. */
export const DEFAULT_UV_DENSITY = 0.8;

/**
 * UV repeat of a pattern tile: the tile is `tileM` metres wide at scale 1; `uvDensity` (UV units per metre of
 * surface, measured per garment by the pipeline) turns that into UV space, so a pattern has the same size in metres
 * on every garment. Bigger `scale` = bigger motifs = fewer repeats.
 */
export function patternRepeat(tileM: number, scale: number, uvDensity: number | undefined): number {
  const density = uvDensity && uvDensity > 0 ? uvDensity : DEFAULT_UV_DENSITY;
  const tile = Math.max(1e-4, tileM) * clampScale(scale);
  return 1 / (tile * density);
}

/** Slider mapping: the scale slider is logarithmic (0 → 0.25×, 0.5 → 1×, 1 → 4×). */
export const scaleToSlider = (scale: number): number => (Math.log2(clampScale(scale)) + 2) / 4;
export const sliderToScale = (t: number): number => clampScale(2 ** (Math.min(1, Math.max(0, t)) * 4 - 2));
