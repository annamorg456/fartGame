// The film kit in the game (docs/GAME_PLAN.md §12.3): the game builds its scene documents (the house, the sniff cut
// scenes, the sessions) with tools/longFilms, which reads the manifest, the character presets and a few asset files
// through tools/kitData.ts. Here the page provides them (the registry it loaded, the presets bundled by Vite, the files
// fetched once) and only then loads the kit's modules: they read the data at module load, so every game module that
// imports the kit is reached through `loadKit` (a dynamic import), never statically.
import { provideKitData } from '../../../tools/kitData.ts';
import type { AssetRegistry } from '../../assets/registry.ts';
import { assetUrl } from '../../assets/registry.ts';
import { type CharacterPreset, parsePreset } from '../../character/presets/preset.ts';
import type * as SceneModule from '../scene/index.ts';

// The same order as the node tools: tools/cast first, then the library presets, each sorted by file name.
const castFiles = import.meta.glob<{ default: unknown }>('../../../tools/cast/*.json', { eager: true });
const libraryFiles = import.meta.glob<{ default: unknown }>('../../data/characters/*.json', { eager: true });

/** Asset files the kit reads at module load (prankBuilder: the fart library). */
const TEXT_FILES = ['sounds/farts/library.json'] as const;

function presets(): CharacterPreset[] {
  const out: CharacterPreset[] = [];
  for (const files of [castFiles, libraryFiles]) {
    for (const key of Object.keys(files).sort()) out.push(parsePreset(files[key]?.default));
  }
  return out;
}

export type GameKit = typeof SceneModule;

let loading: Promise<GameKit> | null = null;

/** Provides the kit data once and loads the game's scene builders (which use the kit). */
export function loadKit(registry: AssetRegistry): Promise<GameKit> {
  loading ??= (async () => {
    const texts = new Map<string, string>();
    await Promise.all(TEXT_FILES.map(async (file) => {
      const response = await fetch(assetUrl(file));
      if (!response.ok) throw new Error(`Could not load ${file} (HTTP ${response.status})`);
      texts.set(file, await response.text());
    }));
    provideKitData({
      root: '',
      assets: registry.entries,
      presets: presets(),
      assetText: (path) => {
        const text = texts.get(path);
        if (text === undefined) throw new Error(`kit data: ${path} was not fetched (add it to TEXT_FILES)`);
        return text;
      },
    });
    return import('../scene/index.ts');
  })();
  return loading;
}
