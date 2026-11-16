// Loads and caches lighting preset files by URL (validated with the preset schema). No React.
import { type LightingPreset, parsePreset } from './preset.ts';

const cache = new Map<string, Promise<LightingPreset>>();

export function loadPreset(url: string): Promise<LightingPreset> {
  let entry = cache.get(url);
  if (!entry) {
    entry = fetch(url).then(async (response) => {
      if (!response.ok) throw new Error(`Could not load the lighting preset ${url} (HTTP ${response.status})`);
      return parsePreset(await response.json());
    });
    entry.catch(() => cache.delete(url));
    cache.set(url, entry);
  }
  return entry;
}
