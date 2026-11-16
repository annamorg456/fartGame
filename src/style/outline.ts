// Ink outlines (ANIME4, SPEC §46.5): which meshes get an inverted-hull outline, how thick and in which colour. A role
// has a default (on for skin, clothes, hair at × 0.7, props, furniture and blankets; off for eyes, mouths, brows, glass,
// emissive parts and the room shell, which ANIME5's edge pass draws), the project's outline settings scale it and a
// per-object override (`styleOverrides.outline` on characters, props and blankets) turns it on or off, scales it and
// can give it its own colour. Resolution: role default × project settings × override. Thickness is in pixels at 1080p
// and scales with the output height, so the viewport, a 1080p video and a 4K still match in proportion. Pure.
import { z } from 'zod';
import type { AnimeSettings } from './anime/settings.ts';
import type { StyleRole } from './registry.ts';

export const OUTLINE_MODES = ['auto', 'on', 'off'] as const;
export type OutlineMode = (typeof OUTLINE_MODES)[number];

/** Per-object outline override (absent fields = auto, × 1, the project colour). */
export interface OutlineOverride {
  mode?: OutlineMode;
  /** Multiplies the thickness (0–4). */
  thickness?: number;
  /** A flat ink colour for this object (absent = the project's colour or coloured lines). */
  color?: string;
}

/** The style overrides of a character, prop or blanket (`styleOverrides`, SPEC §46.5, §46.17). */
export interface StyleOverrides {
  outline?: OutlineOverride;
}

export const OUTLINE_THICKNESS_MAX = 4;

export const outlineOverrideSchema = z.object({
  mode: z.enum(OUTLINE_MODES).optional().catch(undefined),
  thickness: z.number().min(0).max(OUTLINE_THICKNESS_MAX).optional().catch(undefined),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().catch(undefined),
});

export const styleOverridesSchema = z.object({ outline: outlineOverrideSchema.optional() });

/** Which outlines the editor draws (profile field `animeOutlines`; renders 'all'). */
export type OutlineScope = 'all' | 'characters' | 'off';

/** The roles a character's meshes have (the 'characters' scope keeps these). */
const CHARACTER_ROLES: ReadonlySet<StyleRole> = new Set<StyleRole>(['skin', 'eye', 'mouth', 'brow', 'hair', 'garment', 'underlayer', 'vrm']);

/** Pure: true for a role a character's meshes carry. */
export const isCharacterRole = (role: StyleRole): boolean => CHARACTER_ROLES.has(role);

/** The role defaults: thickness factor, or null when the role has no hull outline by default. */
const ROLE_FACTORS: Readonly<Partial<Record<StyleRole, number>>> = {
  skin: 1, garment: 1, underlayer: 1, hair: 0.7, prop: 1, furniture: 1, blanket: 1, vrm: 1,
};

/** Roles an override "On" may add (they are off by default but are real surfaces of the object). */
const ON_ROLES: ReadonlySet<StyleRole> = new Set<StyleRole>(['glass', 'emissive']);

/** Pure: a role's default outline thickness factor (null = no outline by default). */
export function outlineRoleFactor(role: StyleRole): number | null {
  return ROLE_FACTORS[role] ?? null;
}

/** What one mesh draws: its hull thickness in px at 1080p and its ink (null colour = coloured lines). */
export interface ResolvedOutline {
  thicknessPx: number;
  /** Flat ink colour (hex), or null for coloured lines (albedo × COLORED_LINE_FACTOR). */
  color: string | null;
}

/** Coloured lines: the surface colour times this (SPEC §46.5). */
export const COLORED_LINE_FACTOR = 0.35;

/** Pure: true when the project's outline method draws hulls. */
export const methodDrawsHulls = (method: AnimeSettings['outline']['method']): boolean => method === 'hull' || method === 'both';

/**
 * Pure: the outline of a mesh with `role` (null = none). `scope` is the profile's `animeOutlines`; `characterMesh`
 * tells a character's meshes from the rest for the 'characters' scope.
 */
export function resolveOutline(role: StyleRole, outline: AnimeSettings['outline'], override: OutlineOverride | undefined,
  scope: OutlineScope, characterMesh: boolean): ResolvedOutline | null {
  if (scope === 'off' || !methodDrawsHulls(outline.method)) return null;
  if (scope === 'characters' && !characterMesh) return null;
  const mode = override?.mode ?? 'auto';
  if (mode === 'off') return null;
  let factor = outlineRoleFactor(role);
  if (factor === null && mode === 'on' && ON_ROLES.has(role)) factor = 1;
  if (factor === null) return null;
  const thicknessPx = outline.thicknessPx * factor * (override?.thickness ?? 1);
  if (!(thicknessPx > 0)) return null;
  return { thicknessPx, color: override?.color ?? (outline.colored ? null : outline.color) };
}

/** Pure: the line width in output pixels for a thickness given at 1080p (the output height scales it). */
export function outlinePixels(thicknessPx: number, outputHeight: number): number {
  return thicknessPx * outputHeight / 1080;
}

/** Pure: the "Scale with distance" factor: clamp(reference ÷ view depth, 0.5, 1.5); 1 when off. */
export function distanceFactor(depth: number, refDistance: number, on: boolean): number {
  if (!on || !(depth > 0)) return 1;
  return Math.min(1.5, Math.max(0.5, refDistance / depth));
}

/**
 * Pure mirror of the hull's clip-space extrusion (outlineShader.ts): the NDC offset of a vertex whose projected outline
 * normal points along `dir` (any length, clip xy), for a thickness in px at 1080p on an output of `width` × `height`.
 * Equals (2 · px / width, 2 · px / height) along the normalized pixel-space direction with px = outlinePixels(…), so it
 * only depends on the aspect ratio: the same proportion at every output size.
 */
export function outlineNdcOffset(dir: readonly [number, number], thicknessPx: number, width: number, height: number): [number, number] {
  const aspect = width / height;
  const px = dir[0] * aspect;
  const py = dir[1];
  const len = Math.hypot(px, py);
  if (!(len > 1e-9)) return [0, 0];
  const s = thicknessPx * 2 / 1080;
  return [(px / len) * s / aspect, (py / len) * s];
}

/** A change to an outline override (`color: null` clears the colour; `mode: 'auto'` and `thickness: 1` are defaults). */
export interface OutlineOverridePatch {
  mode?: OutlineMode;
  thickness?: number;
  color?: string | null;
}

/**
 * Pure: the style overrides after an outline patch (`null` = clear the outline override). Defaults are left out, and an
 * override with nothing left is absent (undefined), so an object that never changed keeps its document as it was.
 */
export function applyOutlinePatch(current: StyleOverrides | undefined, patch: OutlineOverridePatch | null): StyleOverrides | undefined {
  const outline: OutlineOverride = patch === null ? {} : { ...current?.outline };
  if (patch) {
    if (patch.mode !== undefined) outline.mode = patch.mode;
    if (patch.thickness !== undefined) outline.thickness = Math.min(OUTLINE_THICKNESS_MAX, Math.max(0, patch.thickness));
    if (patch.color === null) delete outline.color;
    else if (patch.color !== undefined) outline.color = patch.color;
  }
  if (outline.mode === 'auto') delete outline.mode;
  if (outline.thickness === 1) delete outline.thickness;
  const next: StyleOverrides = { ...current };
  if (Object.keys(outline).length > 0) next.outline = outline;
  else delete next.outline;
  return Object.keys(next).length > 0 ? next : undefined;
}
