// What the template builders read (tools/templateBuilder.ts, prankBuilder.ts, stackBuilder.ts): the asset manifest, the
// character presets (tools/cast and src/data/characters) and text files under public/assets. Browser-safe, so the game
// can build its scene documents with the film kit (docs/GAME_PLAN.md §12.3): node tools read the files from disk on
// first use (through `process.getBuiltinModule`, so no static node import reaches a browser bundle); the game provides
// the same data from what it fetched (`provideKitData`) before it loads the kit.
import type { AssetEntry } from '../src/assets/manifest.ts';
import { type CharacterPreset, parsePreset } from '../src/character/presets/preset.ts';

export interface KitData {
  /** The repository root on disk ('' in the browser). */
  root: string;
  assets: readonly AssetEntry[];
  presets: readonly CharacterPreset[];
  /** A text file under public/assets (path relative to it, forward slashes). */
  assetText(path: string): string;
}

let provided: KitData | null = null;

/** The game: the data it fetched (before the kit's modules load: they read it at module load). */
export function provideKitData(data: KitData): void {
  provided = data;
}

/** The data (node tools: read from disk on the first call). */
export function kitData(): KitData {
  provided ??= nodeKitData();
  return provided;
}

interface NodeFs { readFileSync(path: string, encoding: 'utf8'): string; readdirSync(path: string): string[] }
interface NodePath { join(...parts: string[]): string; resolve(...parts: string[]): string; dirname(path: string): string }
interface NodeUrl { fileURLToPath(url: string): string }

function nodeKitData(): KitData {
  const getBuiltin = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process?.getBuiltinModule;
  if (!getBuiltin) throw new Error('kit data: not provided (the game must call provideKitData before loading the kit)');
  const fs = getBuiltin('node:fs') as NodeFs;
  const path = getBuiltin('node:path') as NodePath;
  const url = getBuiltin('node:url') as NodeUrl;
  const root = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '..');
  const assetText = (rel: string): string => fs.readFileSync(path.join(root, 'public', 'assets', ...rel.split('/')), 'utf8');
  const manifest = JSON.parse(assetText('manifest.json')) as { assets: AssetEntry[] };
  // Follow-up #32: the template cast (tools/cast, the 26 earlier presets) plus the library presets (src/data/characters).
  const presets: CharacterPreset[] = [];
  for (const presetDir of [path.join(root, 'tools', 'cast'), path.join(root, 'src', 'data', 'characters')]) {
    for (const file of fs.readdirSync(presetDir).filter((f) => f.endsWith('.json'))) {
      presets.push(parsePreset(JSON.parse(fs.readFileSync(path.join(presetDir, file), 'utf8'))));
    }
  }
  return { root, assets: manifest.assets, presets, assetText };
}
