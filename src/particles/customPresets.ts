// My fart presets (P6, SPEC §22.6): a named shape (and Advanced overrides) over a built-in preset, saved in the project
// (`SceneDoc.customPresets`) and in the app library (IndexedDB, app/fartPresetLibrary.ts) so other projects can use
// them. Choosing one copies its preset, color, shape and overrides onto the fart: events stay self-contained, so a
// project renders the same without the library. Pure.
import type { PaletteId } from './params.ts';
import { DEFAULT_PRESET_ID, isParticlePresetId } from './presets.ts';
import { type FartShape, type ParamOverrides, sanitizeOverrides, sanitizeShape } from './shape.ts';

export interface CustomFartPreset {
  id: string;
  name: string;
  /** The built-in preset it shapes. */
  presetId: string;
  palette: PaletteId;
  /** Includes the size. */
  shape: FartShape;
  overrides?: ParamOverrides;
  createdAt: string;
}

/** Values in the dropdowns: built-in ids, or `my:<id>` for a custom preset. */
export const CUSTOM_PREFIX = 'my:';
export const customOptionValue = (id: string): string => `${CUSTOM_PREFIX}${id}`;
export const customIdOf = (value: string): string | null => (value.startsWith(CUSTOM_PREFIX) ? value.slice(CUSTOM_PREFIX.length) : null);

export function createCustomPreset(id: string, name: string, o: { presetId: string; palette: PaletteId; shape?: FartShape; overrides?: ParamOverrides }, now = new Date()): CustomFartPreset {
  const overrides = sanitizeOverrides(o.overrides);
  return {
    id, name: name.trim().slice(0, 60) || 'My fart', presetId: isParticlePresetId(o.presetId) ? o.presetId : DEFAULT_PRESET_ID,
    palette: o.palette, shape: sanitizeShape(o.shape), ...(Object.keys(overrides).length ? { overrides } : {}), createdAt: now.toISOString(),
  };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});

/** True when a fart's preset, shape and overrides are the custom preset's (the dropdown shows it then). */
export function matchesCustom(preset: CustomFartPreset, fart: { presetId: string; shape?: FartShape; overrides?: ParamOverrides }): boolean {
  return preset.presetId === fart.presetId && same(sanitizeShape(preset.shape), sanitizeShape(fart.shape))
    && same(sanitizeOverrides(preset.overrides), sanitizeOverrides(fart.overrides));
}

/** Project presets plus library presets not in the project (same id), by name. */
export function mergeCustomPresets(project: Readonly<Record<string, CustomFartPreset>> | undefined, library: readonly CustomFartPreset[]): CustomFartPreset[] {
  const out = new Map<string, CustomFartPreset>();
  for (const p of library) out.set(p.id, p);
  for (const p of Object.values(project ?? {})) out.set(p.id, p);
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}
