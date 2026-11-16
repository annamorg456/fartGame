// Light objects (SPEC §34.2, LGT1): the light fields of the document entity, their defaults and ranges, the 0–100%
// intensity curve, Kelvin/RGB color, deterministic flicker, the shadow budget and the area light's companion shadow
// spot. Pure: no React, no three.js objects. Lights shine along their local −Z axis (like cameras).
import type { Id } from '../../document/types.ts';
import { hexToLinear, kelvinToLinear, MAX_KELVIN, MIN_KELVIN, type Rgb, shiftKelvin } from './kelvin.ts';
import type { LightRig } from './rigs/model.ts';

export const LIGHT_TYPES = ['sun', 'area', 'spot', 'point', 'practical'] as const;
export type LightType = (typeof LIGHT_TYPES)[number];
/** Types the user can add or switch to (practicals come with their lamp). */
export const ADDABLE_LIGHT_TYPES = ['sun', 'area', 'spot', 'point'] as const;

export const LIGHT_TYPE_LABELS: Readonly<Record<LightType, string>> = {
  sun: 'Sun', area: 'Area light', spot: 'Spot light', point: 'Point light', practical: 'Lamp light',
};

export type LightColor = { mode: 'kelvin'; kelvin: number } | { mode: 'rgb'; hex: string };

export interface LightSpot {
  /** Half-angle of the cone (three.js `angle`), 1–89°. */
  angleDeg: number;
  /** Edge softness 0–1. */
  penumbra: number;
  /** Aims at an item (a character's face, or a bone) instead of along −Z. */
  aimAt?: { targetId: Id; bone?: string };
}

export interface LightFlicker {
  /** 0–1: how deep the brightness dips. */
  amount: number;
  /** Hz-ish: noise cycles per second. */
  speed: number;
  seed: number;
  /** LGT2 (TV glow): slow Kelvin drift in ±hueK (slight hue shifts). Kelvin colors only. */
  hueK?: number;
}

/** Which preset light an entity stands for (re-applying a preset updates it): sun, window fill, key, or a lamp. */
export type PresetSlot = 'sun' | 'window' | 'key' | 'lamp';

export interface LightParams {
  type: LightType;
  on: boolean;
  /** Physical units for the type: sun lux-like (directional), area nits, spot/point/practical candela. */
  intensity: number;
  color: LightColor;
  /** Area: width (m; height = size × aspect). Spot/point/practical: soft-shadow radius (m). Sun: softness. */
  size: number;
  aspect?: number;
  /** Point/spot cutoff distance (m), 0 = physical falloff only. */
  range: number;
  castShadow: boolean;
  spot?: LightSpot;
  /** A room lamp: light and emissive bulb/shade switch together. */
  practical?: { propId: Id };
  flicker?: LightFlicker;
  /** Created by a lighting preset or rig; still editable and deletable. */
  presetOwned: boolean;
  /** LGT1: the preset light this entity stands for (absent on user lights). */
  presetSlot?: PresetSlot;
  /** HOUSE1: which of the slot's lights (a house has a window fill per window); absent = 0. */
  presetIndex?: number;
  /** LGT2 (SPEC §34.3): member of a video lighting rig (follow, sweep, role). */
  rig?: LightRig;
  /** LGT2: brightness factor set by a rig that dims the other lights (TV glow, flashlight, party); absent = 1. */
  rigDim?: { rigId: Id; factor: number };
}

export const INTENSITY_MAX = 100000;
export const SIZE_RANGE: Readonly<Record<LightType, readonly [number, number]>> = {
  sun: [0, 10], area: [0.05, 10], spot: [0, 1], point: [0, 1], practical: [0, 1],
};
export const ASPECT_RANGE = [0.05, 20] as const;
export const RANGE_MAX = 100;
export const SPOT_ANGLE_RANGE = [1, 89] as const;

/** 100% on the intensity slider (SPEC §34.2: a per-type reference intensity). */
export const REFERENCE_INTENSITY: Readonly<Record<LightType, number>> = {
  sun: 5, area: 6, spot: 40, point: 20, practical: 10,
};

/** Perceptual curve: physical = reference × p² (p = slider 0–1). */
export function percentToIntensity(type: LightType, percent: number): number {
  const p = Math.max(0, percent) / 100;
  return REFERENCE_INTENSITY[type] * p * p;
}

export function intensityToPercent(type: LightType, intensity: number): number {
  return Math.sqrt(Math.max(0, intensity) / REFERENCE_INTENSITY[type]) * 100;
}

export function defaultLightParams(type: LightType): LightParams {
  const base = { type, on: true, range: 0, presetOwned: false } as const;
  switch (type) {
    case 'sun':
      return { ...base, intensity: 4.5, color: { mode: 'kelvin', kelvin: 5600 }, size: 2, castShadow: true };
    case 'area':
      return { ...base, intensity: 6, color: { mode: 'kelvin', kelvin: 4000 }, size: 1, aspect: 0.6, castShadow: false };
    case 'spot':
      return { ...base, intensity: 30, color: { mode: 'kelvin', kelvin: 3000 }, size: 0.1, castShadow: true, spot: { angleDeg: 30, penumbra: 0.45 } };
    case 'point':
      return { ...base, intensity: 10, color: { mode: 'kelvin', kelvin: 2700 }, size: 0.1, castShadow: false };
    case 'practical':
      return { ...base, intensity: 8, color: { mode: 'kelvin', kelvin: 2700 }, size: 0.15, castShadow: true };
  }
}

/** Linear light color; the scene's temperature shift applies to Kelvin colors only. */
export function lightColorLinear(color: LightColor, shiftK = 0): Rgb {
  return color.mode === 'kelvin' ? kelvinToLinear(shiftKelvin(color.kelvin, shiftK)) : hexToLinear(color.hex);
}

export const clampKelvin = (k: number): number => Math.min(MAX_KELVIN, Math.max(MIN_KELVIN, Math.round(k)));

/** PCF shadow radius (texels) from `size`: sun softness is the radius, spot/point sizes are meters. */
export function shadowRadius(type: LightType, size: number): number {
  if (type === 'sun') return Math.max(0, size);
  return 1 + Math.max(0, size) * 20;
}

// ---- deterministic flicker (SPEC §34.2/§34.3: TV glow; seeded noise over t) ----

function hash(seed: number, i: number): number {
  let h = (Math.imul(seed | 0, 0x27d4eb2d) ^ Math.imul(i | 0, 0x165667b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth value noise in [0, 1). */
export function valueNoise(seed: number, x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  const a = hash(seed, i);
  const b = hash(seed, i + 1);
  return a + (b - a) * u;
}

/** Brightness multiplier (0–1) at scene time `t`: the same t always gives the same value. */
export function flickerFactor(flicker: LightFlicker | undefined, t: number): number {
  if (!flicker || flicker.amount <= 0) return 1;
  const x = t * Math.max(0, flicker.speed);
  const n = 0.65 * valueNoise(flicker.seed, x) + 0.35 * valueNoise(flicker.seed + 101, x * 2.3);
  return Math.max(0, 1 - Math.min(1, flicker.amount) * n);
}

// ---- shadow budget (SPEC §34.2) ----

export const SHADOW_BUDGET = { preview: 4, final: 8 } as const;

/** Point-like lights render a cube map (6 shadow renders). */
export const isCubeShadow = (type: LightType): boolean => type === 'point' || type === 'practical';

/** What a light's shadow counts in the budget: 1, a cube `cubeCost` (LGT1: 2 maps; PERF2's editor: its 6 renders). */
export function shadowCost(type: LightType, cubeCost = 2): number {
  return isCubeShadow(type) ? cubeCost : 1;
}

export interface ShadowCandidate {
  id: Id;
  type: LightType;
}

const PRIORITY: Readonly<Record<LightType, number>> = { sun: 0, spot: 1, area: 2, practical: 3, point: 4 };

/**
 * Which shadow-casting lights get a shadow inside `budget` maps. Candidates are lights that are on, visible and have
 * shadows on (practicals: only the one lamp chosen by the nearest-lamp rule). Sun first, then spots, area lights,
 * the lamp and point lights, each in the given (document) order. The rest render unshadowed and are listed in `over`.
 */
export function allocateShadows(
  candidates: readonly ShadowCandidate[], budget: number, cubeCost = 2,
): { shadowed: Id[]; over: Id[] } {
  const sorted = candidates.map((c, i) => ({ c, i })).sort((a, b) => PRIORITY[a.c.type] - PRIORITY[b.c.type] || a.i - b.i);
  const shadowed: Id[] = [];
  const over: Id[] = [];
  let used = 0;
  for (const { c } of sorted) {
    const cost = shadowCost(c.type, cubeCost);
    if (used + cost <= budget) {
      shadowed.push(c.id);
      used += cost;
    } else over.push(c.id);
  }
  return { shadowed, over };
}

// ---- area light companion (SPEC §34.2, §17 item 27) ----

/** Share of an area light's light carried by the companion shadow spot. */
export const COMPANION_SHARE = 0.3;
/** Object name of the companion spot (LGT3: the path tracer folds it back into its area light). */
export const AREA_COMPANION_NAME = 'ss-light-companion';

export interface AreaCompanion {
  /** RectAreaLight luminance after the companion's share. */
  areaIntensity: number;
  /** Companion spot intensity (cd): luminance × area along the normal, times its share. */
  spotIntensity: number;
  angleRad: number;
  penumbra: number;
  /** Distance behind the area light (m, along +Z local) so the spot's cone covers the panel. */
  back: number;
  /** PCF radius: larger panels give softer shadows. */
  shadowRadius: number;
}

export function areaCompanion(intensity: number, width: number, height: number): AreaCompanion {
  const area = Math.max(1e-4, width * height);
  const half = Math.max(width, height) / 2;
  const angleRad = (60 * Math.PI) / 180;
  return {
    areaIntensity: intensity * (1 - COMPANION_SHARE),
    spotIntensity: intensity * area * COMPANION_SHARE,
    angleRad,
    penumbra: 1,
    back: half / Math.tan(angleRad),
    shadowRadius: 2 + Math.min(12, Math.sqrt(area) * 4),
  };
}

// ---- packed colors for timeline keys ----

export function hexToPacked(hex: string): number {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  return Number.isFinite(n) ? n : 0xffffff;
}

export function packedToHex(value: number): string {
  const n = Math.min(0xffffff, Math.max(0, Math.round(value)));
  return `#${n.toString(16).padStart(6, '0')}`;
}

/** Channel-wise interpolation of two packed sRGB colors. */
export function lerpPacked(a: number, b: number, u: number): number {
  const ch = (v: number, s: number): number => (Math.round(v) >> s) & 255;
  const mix = (s: number): number => Math.round(ch(a, s) + (ch(b, s) - ch(a, s)) * u);
  return (mix(16) << 16) | (mix(8) << 8) | mix(0);
}

/** Comparable summary of a light's look (edited-preset-light detection). Transform rounded to 1 mm / 0.1°. */
export function lightSignature(light: LightParams & { transform: { position: number[]; rotationDeg: number[] } }): string {
  const r = (v: number, f: number): number => Math.round(v * f) / f;
  return JSON.stringify([
    light.type, light.on, r(light.intensity, 1000), light.color, r(light.size, 1000), light.aspect === undefined ? null : r(light.aspect, 1000),
    r(light.range, 1000), light.castShadow, light.spot ?? null, light.flicker ?? null,
    light.transform.position.map((v) => r(v, 1000)), light.transform.rotationDeg.map((v) => r(v, 10)),
  ]);
}
