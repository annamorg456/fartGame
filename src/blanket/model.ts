// Blanket params and bed supports (SPEC §28.1–§28.2, BL1). A blanket is an entity parented to a bed; its shape is a
// pure function of these params, the bed's support (mattress box in bed space) and the capsule heightfield. Pure.
//
// Bed space (the bed prop's local frame, glTF axes): origin on the floor at the footprint center, +Y up, the head at
// −Z and the foot at +Z (pipeline beds face −Y in Blender = +Z here). "Left" is the lying person's left = +X, as for
// the bed anchors (lie_left sits at +X).
import type { TuckSides } from './cloth/tuck.ts';
import type { FabricId } from './fabrics.ts';

export interface BlanketLook {
  /** sRGB hex tint. */
  color: string;
  /** Linen texture id (manifest `texture.linen_*`), or null for the plain default. */
  textureId: string | null;
}

export interface BlanketParams {
  /** 0 = folded down at the foot … 1 = flat up to the pillows … 1.25 = over the pillows (BL3: heads hidden). */
  cover: number;
  /** Fold band: 0 = a crisp, tight fold … 1 = a big, puffy rounded fold. */
  fold: number;
  /** Lifts the left (+X) side edge, as when someone gets in. 0–1. */
  sideLiftL: number;
  /** Lifts the right (−X) side edge. 0–1. */
  sideLiftR: number;
  /** Seeded vertex wrinkles and normal map strength. 0–1. */
  wrinkle: number;
  /** Wrinkle noise seed. */
  seed: number;
  look: BlanketLook;
  /** BL3 (§38.2): 0–1, the share of trapped fart gas that leaks out at the hems as faint wisps (default 0.1). */
  leak: number;
  /**
   * S3 (§29.8): the blanket goes over the whole pile (every character over the bed raises it, stacked ones too).
   * Absent/false = CLIP2: characters stacked on the bed's characters lie on top of it.
   */
  overPile?: boolean;
  /**
   * BLQ1 (§44.1): the baked cloth starts flat 45 cm above the bed and falls onto it at frame 0 instead of starting
   * from this shape settled. No UI (test scenes set it). Absent/false = the settled shape.
   */
  dropIn?: boolean;
  /** BLQ2 (§44.2): fabric preset (look and simulation); absent = quilted on beds, fleece on couches. */
  fabric?: FabricId;
  /** BLQ2: tucked edges, pinned under the mattress (absent = none). */
  tuck?: TuckSides;
  /** BLQ2: a thin top sheet under the duvet, showing at its hems and the fold (absent = none). */
  sheet?: boolean;
  /**
   * Follow-up #45 (§49.2): scene second the cloth bake starts at (settled there); the bake covers
   * [bakeFrom, bakeFrom + MAX_BAKE_SECONDS] and the parametric blanket shows outside it. Absent = 0 (as before).
   */
  bakeFrom?: number;
  /** §49.2: 0–1, keyable: cuts the duvet away from the `cutawaySide` edge (0) to the centre line (1). Absent = 0. */
  cutaway?: number;
  /** §49.2: the edge the cutaway starts from: the left (+X) or right (−X) side, or the foot. Absent = 'r'. */
  cutawaySide?: CutawaySide;
}

/** §49.2: where the cutaway opens the duvet from. */
export type CutawaySide = 'l' | 'r' | 'foot';
export const CUTAWAY_SIDES: readonly CutawaySide[] = ['l', 'r', 'foot'];
export const DEFAULT_CUTAWAY_SIDE: CutawaySide = 'r';

export type BlanketNumericKey = 'cover' | 'fold' | 'sideLiftL' | 'sideLiftR' | 'wrinkle' | 'leak';

/** BL3 (§38.1): the cover may go past 1, over the pillows. */
export const COVER_MAX = 1.25;
export const DEFAULT_LEAK = 0.1;

export interface BlanketParamDef {
  key: BlanketNumericKey;
  label: string;
  min: number;
  max: number;
  step: number;
}

export const BLANKET_PARAM_DEFS: readonly BlanketParamDef[] = [
  { key: 'cover', label: 'Cover', min: 0, max: COVER_MAX, step: 0.01 },
  { key: 'fold', label: 'Fold', min: 0, max: 1, step: 0.01 },
  { key: 'sideLiftL', label: 'Side lift left', min: 0, max: 1, step: 0.01 },
  { key: 'sideLiftR', label: 'Side lift right', min: 0, max: 1, step: 0.01 },
  { key: 'wrinkle', label: 'Wrinkles', min: 0, max: 1, step: 0.01 },
  { key: 'leak', label: 'Gas leak', min: 0, max: 1, step: 0.01 },
];

export const DEFAULT_BLANKET_COLOR = '#dfe4e8';
export const DEFAULT_BLANKET_TEXTURE = 'texture.linen_plain';

export function defaultBlanketParams(): BlanketParams {
  return {
    cover: 0.85, fold: 0.4, sideLiftL: 0, sideLiftR: 0, wrinkle: 0.5, seed: 1,
    look: { color: DEFAULT_BLANKET_COLOR, textureId: DEFAULT_BLANKET_TEXTURE }, leak: DEFAULT_LEAK,
  };
}

export const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
export const clampCover = (v: number): number => (Number.isFinite(v) ? Math.min(COVER_MAX, Math.max(0, v)) : 0);
/** Clamps a blanket param to its range (cover 0–1.25, the rest 0–1). */
export const clampBlanketParam = (key: BlanketNumericKey, v: number): number => (key === 'cover' ? clampCover(v) : clamp01(v));

/** The mattress box a blanket lies on, in bed space (meters). */
export interface BedSupport {
  /** Mattress width (X) and length (Z). */
  width: number;
  length: number;
  /** Mattress top height. */
  top: number;
  /** Mattress center on Z (the head end is at centerZ − length / 2). */
  centerZ: number;
  /** Where the blanket's head hem lies at cover 1 (just below the pillows). */
  coverHeadZ: number;
  /** Radius of the cloth over the rounded mattress edges. */
  edgeRadius: number;
  /** Cloth overhang past the side and foot edges. */
  hang: number;
  /** Cloth (duvet) thickness. */
  thickness: number;
  /** BL2 (§28.4): where heads rest, in bed space; `top` is the height a head's back settles to (pillow squashed). */
  pillowArea: PillowArea;
  /** BL2: at cover 0 the fold line sits this far (m) from the foot edge (beds: 0.45; couch throws: 0.12). */
  footFoldGap?: number;
  /** BL2 (§28.5): a bed's mattress, or a couch seat (couch throw: the foot is the seat's front edge). */
  kind?: 'bed' | 'couch';
}

export interface PillowArea {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  top: number;
}

/**
 * Known beds (measured from the pipeline builds, asset-pipeline/blender/furniture/bedroom.py: 1.6 × 2.0 m mattress,
 * top at 0.54 m, pillows 0.48–0.94 m from the head). Other assets tagged "bed" get a support from their dimensions.
 */
const SUPPORTS: Readonly<Record<string, BedSupport>> = {
  'furniture.bed_double': {
    width: 1.6, length: 2.0, top: 0.54, centerZ: 0, coverHeadZ: -0.41, edgeRadius: 0.06, hang: 0.3, thickness: 0.03,
    // Two pillows 0.48–0.94 m from the head, top 0.76 m (bedroom.py); a head sinks to about 0.7 m.
    pillowArea: { minX: -0.74, maxX: 0.74, minZ: -0.94, maxZ: -0.48, top: 0.7 },
  },
};

/** Support of a bed asset: the measured one, else derived from its bounding dimensions [x, y, z]. */
export function bedSupport(assetId: string, dimensions?: readonly number[]): BedSupport {
  const known = SUPPORTS[assetId];
  if (known) return known;
  const [w = 1.76, h = 1.05, l = 2.18] = dimensions ?? [];
  const width = Math.max(0.6, w - 0.16);
  const length = Math.max(1.2, l - 0.18);
  const top = Math.min(0.7, Math.max(0.3, h * 0.5));
  const head = -length / 2;
  return {
    width, length, top, centerZ: 0, coverHeadZ: head + 0.6, edgeRadius: 0.06, hang: 0.3, thickness: 0.03,
    pillowArea: { minX: -width / 2 + 0.06, maxX: width / 2 - 0.06, minZ: head + 0.06, maxZ: head + 0.52, top: top + 0.16 },
  };
}

/** Cloth size: across (width + both side hangs) and along (cover-1 head hem to the foot edge, plus the foot hang). */
export function clothSize(s: BedSupport): { width: number; length: number } {
  const footZ = s.centerZ + s.length / 2;
  return { width: s.width + 2 * s.hang, length: footZ - s.coverHeadZ + s.hang };
}

/** True for beds (bed actions, the duvet swap). */
export const isBedAsset = (tags: readonly string[]): boolean => tags.includes('bed');

/** BL2 (§28.5): couches take a throw blanket. */
export const isCouchAsset = (tags: readonly string[]): boolean => !tags.includes('bed') && (tags.includes('couch') || tags.includes('sofa'));

/** True for assets a blanket can lie on (beds and couches). */
export const holdsBlanket = (tags: readonly string[]): boolean => isBedAsset(tags) || isCouchAsset(tags);

/** The seat anchors a couch support is measured from (manifest anchors, §8.1). */
export interface SeatAnchorInfo {
  type: string;
  position: readonly number[];
  surfaceHeight: number;
  backrest?: { offset: number } | undefined;
}

/**
 * Couch throw support (SPEC §28.5, simplified): the seat as the "mattress", from the backrest front (the head line) to
 * the seat's front edge (the foot, where the throw drapes over the knees). The throw is narrower than the seat, so its
 * side hangs sink into the cushions out of sight; the backrest plane is not modeled (the head hem stops at it).
 * Cover 0 = folded over the knees, 1 = spread over the lap up to the backrest.
 */
export function couchSupport(dimensions: readonly number[] | undefined, anchors: readonly SeatAnchorInfo[] = []): BedSupport {
  const [w = 2.1, , d = 0.92] = dimensions ?? [];
  const seats = anchors.filter((a) => a.type === 'sit' || a.type === 'sit_edge');
  const top = seats[0]?.surfaceHeight ?? 0.45;
  const backZ = seats.length ? Math.max(...seats.map((a) => (a.position[2] ?? 0) - (a.backrest?.offset ?? 0.2))) : -d / 2 + 0.3;
  const frontZ = d / 2;
  const span = seats.length ? Math.max(...seats.map((a) => a.position[0] ?? 0)) - Math.min(...seats.map((a) => a.position[0] ?? 0)) : w * 0.5;
  const length = Math.max(0.3, frontZ - backZ);
  return {
    width: Math.min(1.4, Math.max(0.9, span + 0.4)), length, top, centerZ: (frontZ + backZ) / 2, coverHeadZ: backZ + 0.02,
    edgeRadius: 0.05, hang: 0.14, thickness: 0.012, footFoldGap: 0.12, kind: 'couch',
    pillowArea: { minX: 1, maxX: -1, minZ: 1, maxZ: -1, top },
  };
}

/** The support a blanket lies on for a prop asset: a bed's mattress, a couch seat, or null. */
export function blanketSupport(asset: { id: string; tags: readonly string[]; dimensions?: readonly number[] | undefined; anchors?: readonly SeatAnchorInfo[] | undefined }): BedSupport | null {
  if (isBedAsset(asset.tags)) return bedSupport(asset.id, asset.dimensions);
  if (isCouchAsset(asset.tags)) return couchSupport(asset.dimensions, asset.anchors);
  return null;
}
