// SWIM1 (SPEC §40.3) look extras: hardware finishes (rings, sliders, underwire), imported-image looks (a tiled pattern
// or a placed print, opaque: the image's alpha is ignored, §6.6), and the matching-set sync between a swim top and
// bottom. Plain data and pure functions (unit-tested in swimLook.test.ts); no three.js, no React.
import type { GarmentLook } from './garmentLook.ts';

export const HARDWARE_FINISHES = ['gold', 'silver', 'black', 'tortoiseshell'] as const;
export type HardwareFinish = (typeof HARDWARE_FINISHES)[number];

export const HARDWARE_LABELS: Record<HardwareFinish, string> = {
  gold: 'Gold', silver: 'Silver', black: 'Black', tortoiseshell: 'Tortoiseshell',
};

/** Hardware zone material per finish: default color (sRGB), metalness, roughness. Tortoiseshell is glossy resin. */
export const HARDWARE_PRESETS: Record<HardwareFinish, { color: string; metalness: number; roughness: number }> = {
  gold: { color: '#d8ae5a', metalness: 1, roughness: 0.28 },
  silver: { color: '#cfd3d8', metalness: 1, roughness: 0.22 },
  black: { color: '#2a2a2e', metalness: 0.7, roughness: 0.35 },
  tortoiseshell: { color: '#7a4422', metalness: 0, roughness: 0.18 },
};

export const isHardwareFinish = (v: unknown): v is HardwareFinish =>
  typeof v === 'string' && (HARDWARE_FINISHES as readonly string[]).includes(v);

/** The look zones a swim slot can list besides main and secondary (manifest `slot.swim.zones`). */
export type SwimZone = 'trim' | 'ties' | 'hardware';

/** Imported image on a garment: tiled at real-world size, or one placed print (outside it the fabric shows). */
export interface LookImage {
  /** `SceneDoc.imports` id of a `kind: 'image'` file. */
  importId: string;
  mode: 'tile' | 'print';
  /** 0.25–4× the base size (IMAGE_TILE_M for tiles, PRINT_SIZE_M for prints). */
  scale: number;
  /** Degrees. */
  rotation: number;
  /** Print position: UV offset from the slot's `swim.printCenter` (each axis −1…1). Tiles ignore it. */
  offset: [number, number];
}

/** Width in metres of one tile of an imported image at scale 1. */
export const IMAGE_TILE_M = 0.2;
/** Width in metres of a placed print at scale 1. */
export const PRINT_SIZE_M = 0.12;
export const IMAGE_SCALE_MIN = 0.25;
export const IMAGE_SCALE_MAX = 4;
export const PRINT_OFFSET_MAX = 1;

const clamp = (v: number, lo: number, hi: number, fallback: number): number =>
  (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);

/** Degrees in [-180, 180), rounded to 0.1° (so equal looks share a key). Non-finite = 0. */
export function normalizeDeg(v: number): number {
  if (!Number.isFinite(v)) return 0;
  const d = ((((v + 180) % 360) + 360) % 360) - 180;
  return Math.round(d * 10) / 10 || 0;
}

/** A cleaned image look, or null when it is not usable (no import id, unknown mode). */
export function cleanLookImage(value: unknown): LookImage | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Partial<LookImage>;
  if (typeof v.importId !== 'string' || v.importId.length === 0 || v.importId.length > 100) return null;
  if (v.mode !== 'tile' && v.mode !== 'print') return null;
  const offset = Array.isArray(v.offset) ? v.offset : [0, 0];
  return {
    importId: v.importId,
    mode: v.mode,
    scale: clamp(Number(v.scale), IMAGE_SCALE_MIN, IMAGE_SCALE_MAX, 1),
    rotation: normalizeDeg(Number(v.rotation ?? 0)),
    offset: [
      Math.round(clamp(Number(offset[0]), -PRINT_OFFSET_MAX, PRINT_OFFSET_MAX, 0) * 1e4) / 1e4,
      Math.round(clamp(Number(offset[1]), -PRINT_OFFSET_MAX, PRINT_OFFSET_MAX, 0) * 1e4) / 1e4,
    ],
  };
}

export const imageKey = (image: LookImage | null): string =>
  (image ? `${image.importId}|${image.mode}|${image.scale.toFixed(3)}|${image.rotation.toFixed(1)}`
    + (image.mode === 'print' ? `|${image.offset[0].toFixed(4)},${image.offset[1].toFixed(4)}` : '') : 'noimg');

// --- Matching set (an outfit-level toggle): the look of a swim top and bottom stays in sync.

/** The fields a matching set mirrors between the top and the bottom. */
export const MATCHED_FIELDS = [
  'color', 'secondary', 'trim', 'ties', 'hardware', 'hardwareFinish', 'pattern', 'patternScale', 'patternRotation', 'fabric', 'image',
] as const satisfies ReadonlyArray<keyof GarmentLook>;

/** Which side of a matching set a worn garment is (swim tops pair with swim bottoms; one-pieces have no partner). */
export type PairSide = 'top' | 'bottom';
export type PairOf = (assetId: string) => PairSide | undefined;

interface LookItem {
  assetId: string;
  look?: GarmentLook;
}

/** The slot defaults of the source piece, used where its look has no override (so both pieces really match). */
export type LookFallback = Partial<Pick<GarmentLook, 'color' | 'fabric' | 'pattern'>>;

/** `target` with the matched fields of `source` (missing in source and fallback = removed in target). */
export function matchedLook(source: GarmentLook | undefined, target: GarmentLook | undefined, fallback?: LookFallback): GarmentLook | undefined {
  const next: Record<string, unknown> = { ...(target ?? {}) };
  for (const field of MATCHED_FIELDS) {
    const value = source?.[field] ?? (fallback as GarmentLook | undefined)?.[field];
    if (value === undefined) delete next[field];
    else next[field] = typeof value === 'object' ? structuredClone(value) : value;
  }
  return Object.keys(next).length > 0 ? (next as GarmentLook) : undefined;
}

/** The worn garments on the other side of `assetId`'s matching set (a top's bottoms, a bottom's tops). */
export function matchingPartners(items: readonly LookItem[], assetId: string, pairOf: PairOf): string[] {
  const side = pairOf(assetId);
  if (!side) return [];
  return items.filter((i) => i.assetId !== assetId && pairOf(i.assetId) !== undefined && pairOf(i.assetId) !== side)
    .map((i) => i.assetId);
}

const withLook = <T extends LookItem>(item: T, look: GarmentLook | undefined): T => {
  const copy: T = { ...item };
  if (look) copy.look = look;
  else delete copy.look;
  return copy;
};

/**
 * Mirrors the look of `changedAssetId` onto its matching-set partners. Returns new items (the input is not changed);
 * the same items when the garment has no partner. `fallback` = the changed piece's slot defaults.
 */
export function syncMatchingSet<T extends LookItem>(items: readonly T[], changedAssetId: string, pairOf: PairOf, fallback?: LookFallback): T[] {
  const source = items.find((i) => i.assetId === changedAssetId);
  const partners = new Set(matchingPartners(items, changedAssetId, pairOf));
  if (!source || partners.size === 0) return [...items];
  return items.map((item) => (partners.has(item.assetId) ? withLook(item, matchedLook(source.look, item.look, fallback)) : item));
}

/**
 * A newly worn swim piece takes the look of the partner already worn (equip with the toggle on). The first partner
 * in outfit order wins; `fallback` gives the partner's slot defaults. Returns new items.
 */
export function adoptMatchingLook<T extends LookItem>(
  items: readonly T[], newAssetId: string, pairOf: PairOf, fallback?: (partnerId: string) => LookFallback | undefined,
): T[] {
  const partner = matchingPartners(items, newAssetId, pairOf)[0];
  if (!partner) return [...items];
  const only: PairOf = (id) => (id === partner || id === newAssetId ? pairOf(id) : undefined);
  return syncMatchingSet(items, partner, only, fallback?.(partner));
}
