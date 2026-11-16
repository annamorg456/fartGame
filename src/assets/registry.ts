// Asset registry: loads and validates the manifest once, then answers lookups by id and type.
import { type AssetEntry, type AssetType, manifestSchema } from './manifest.ts';

export const ASSET_BASE = `${import.meta.env.BASE_URL}assets/`;

/** Absolute URL of a path relative to the assets folder. */
export function assetUrl(rel: string): string {
  return `${ASSET_BASE}${rel}`;
}

export class AssetRegistry {
  private readonly byId: Map<string, AssetEntry>;
  /** B11: app-rendered thumbnails that replace the pipeline's (tools/thumbnails.ts), by asset id → absolute URL. */
  private thumbOverrides = new Map<string, string>();
  /** B16: entries of the open document's imported models ('imported.<hash>'); not listed by `ofType`. */
  private imported = new Map<string, AssetEntry>();

  constructor(readonly entries: readonly AssetEntry[]) {
    this.byId = new Map(entries.map((e) => [e.id, e]));
  }

  get(id: string): AssetEntry | undefined {
    return this.byId.get(id) ?? this.imported.get(id);
  }

  /** B16: replaces the imported model entries (src/app/importedAssets.ts keeps them in sync with the document). */
  setImported(entries: readonly AssetEntry[]): void {
    this.imported = new Map(entries.map((e) => [e.id, e]));
  }

  ofType(...types: AssetType[]): AssetEntry[] {
    return this.entries.filter((e) => types.includes(e.type));
  }

  /** Textures of one kind (floor, wallpaper, fabric, rug), in manifest order. */
  textures(kind: NonNullable<AssetEntry['texture']>['kind']): AssetEntry[] {
    return this.entries.filter((e) => e.type === 'texture' && e.texture?.kind === kind);
  }

  /** Absolute URL of one of an asset's files. */
  url(entry: AssetEntry, variant = 'default'): string {
    const file = entry.files[variant] ?? Object.values(entry.files)[0];
    if (!file) throw new Error(`Asset ${entry.id} has no files`);
    return assetUrl(file);
  }

  thumbnailUrl(entry: AssetEntry): string | null {
    return this.thumbOverrides.get(entry.id) ?? (entry.thumbnail ? assetUrl(entry.thumbnail) : null);
  }

  setThumbnailOverrides(overrides: ReadonlyMap<string, string>): void {
    this.thumbOverrides = new Map(overrides);
  }
}

let loading: Promise<AssetRegistry> | null = null;

export function loadRegistry(): Promise<AssetRegistry> {
  loading ??= (async () => {
    const response = await fetch(assetUrl('manifest.json'));
    if (!response.ok) throw new Error(`Could not load the asset list (HTTP ${response.status})`);
    const result = manifestSchema.safeParse(await response.json());
    if (!result.success) throw new Error(`The asset list is invalid: ${result.error.issues[0]?.message ?? 'unknown error'}`);
    return new AssetRegistry(result.data.assets);
  })();
  return loading;
}
