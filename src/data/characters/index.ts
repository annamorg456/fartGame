// The shipped character presets (brief §4.7, B11): one JSON file per preset, women (f*) first, then men (m*).
// Follow-up #32: the library keeps a few characters in their 20s in underwear, one per body type and sex, dressed with
// the Clothes tab; the 26 earlier presets moved to tools/cast, where only the template generators read them.
// Each file is validated and completed with the defaults by parsePreset; an invalid file is skipped with a warning.
import { type CharacterPreset, parsePreset } from '../../character/presets/preset.ts';

const files = import.meta.glob<{ default: unknown }>('./*.json', { eager: true });

function load(): CharacterPreset[] {
  const out: CharacterPreset[] = [];
  for (const key of Object.keys(files).sort()) {
    try {
      out.push(parsePreset(files[key]?.default));
    } catch (error) {
      console.warn(`Skipping character preset ${key}`, error);
    }
  }
  return out;
}

export const SHIPPED_PRESETS: readonly CharacterPreset[] = load();
