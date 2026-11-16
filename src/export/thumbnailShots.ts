// Thumbnail shots (B11): what a Library thumbnail shows, as plain data. One rule set for every kind (presets,
// garments, hair, clips), so thumbnails share the same framing and lighting (thumbnailRenderer.ts). Pure functions,
// unit-tested in thumbnails.test.ts.
import type { AssetEntry } from '../assets/manifest.ts';
import type { Sex } from '../character/body/params.ts';
import { type PresetLook, presetLookHash } from '../character/presets/preset.ts';
import { DEFAULT_BODY_PARAMS, DEFAULT_HAIR_PARAMS, DEFAULT_HEAD_PARAMS, DEFAULT_OUTFIT_IDS } from '../document/factory.ts';
import type { BodyParams, HairParams, HeadParams, OutfitState, UnderlayerParams } from '../document/types.ts';

/**
 * Bump when the framing, lights, size, default pose or the base bodies change: cached and published thumbnails with an
 * older version are rendered again. 2: BODY1 built base bodies. 3: follow-up #44 rebuilt stand_relaxed (the retarget's
 * trunk and clavicle calibration, the stance pass's knees).
 */
export const THUMBNAIL_RENDER_VERSION = 3;
/** Output size in pixels (portrait 4:5, the Library card's aspect). */
export const THUMBNAIL_SIZE = { width: 256, height: 320 } as const;
/** Standing pose of preset thumbnails (falls back to the body's idle when the clip library is missing). */
export const THUMBNAIL_CLIP = 'clip.stand_relaxed';

/** full: the whole posed body; head: head and shoulders; feet: the feet and shins. */
export type ShotFraming = 'full' | 'head' | 'feet';

export interface CharacterShot {
  sex: Sex;
  body: BodyParams;
  head: HeadParams;
  hair: HairParams;
  outfit: OutfitState;
  /** SWIM2: underlayer styles and look (absent = the defaults). */
  underlayer?: UnderlayerParams;
  clipId: string;
  /** Scene time in seconds the pose is sampled at. */
  time: number;
  framing: ShotFraming;
}

export type ThumbnailKind = 'preset' | 'garment' | 'hair' | 'clip';

/** IndexedDB cache key of a thumbnail: kind, render version and a hash of the shot. */
export function thumbnailCacheKey(kind: ThumbnailKind, hash: string): string {
  return `${kind}:v${THUMBNAIL_RENDER_VERSION}:${hash}`;
}

/** The shot of a character preset: full body, standing relaxed. */
export function presetShot(look: PresetLook): CharacterShot {
  return {
    sex: look.sex, body: { ...look.body }, head: structuredClone(look.head), hair: { ...look.hair },
    outfit: structuredClone(look.outfit), ...(look.underlayer ? { underlayer: structuredClone(look.underlayer) } : {}),
    clipId: THUMBNAIL_CLIP, time: 0, framing: 'full',
  };
}

export function presetThumbnailKey(look: PresetLook): string {
  return thumbnailCacheKey('preset', presetLookHash(look));
}

function neutral(sex: Sex, outfitIds: readonly string[]): CharacterShot {
  return {
    sex, body: { ...DEFAULT_BODY_PARAMS }, head: structuredClone(DEFAULT_HEAD_PARAMS) as HeadParams,
    hair: { ...DEFAULT_HAIR_PARAMS[sex] }, outfit: { items: outfitIds.map((assetId) => ({ assetId })) },
    clipId: THUMBNAIL_CLIP, time: 0, framing: 'full',
  };
}

const sexOf = (entry: AssetEntry): Sex => (entry.tags.includes('female') ? 'female' : 'male');
const HEAD_SOCKETS = new Set(['head', 'eyes', 'neck']);

/** A garment on the neutral body: worn alone (outerwear over a t-shirt), framed on its region. */
export function garmentShot(entry: AssetEntry): CharacterShot | null {
  const slot = entry.slot;
  if (entry.type !== 'garment' || !slot) return null;
  const sex: Sex = slot.sexes.includes('female') ? 'female' : 'male';
  const ids = slot.requires?.includes('upper') ? ['garment.tshirt', entry.id] : [entry.id];
  const shot = neutral(sex, ids);
  if (slot.category === 'footwear') shot.framing = 'feet';
  else if (slot.category === 'accessory' && slot.occupies.some((s) => HEAD_SOCKETS.has(s))) shot.framing = 'head';
  return shot;
}

/** A hair style or beard on the neutral head, dressed in the default outfit. */
export function hairShot(entry: AssetEntry): CharacterShot | null {
  if (entry.type !== 'hair') return null;
  const beard = entry.tags.includes('beard');
  const shot = neutral(beard ? 'male' : sexOf(entry), DEFAULT_OUTFIT_IDS);
  if (beard) shot.head.beardId = entry.id;
  else shot.hair.styleId = entry.id;
  shot.framing = 'head';
  return shot;
}

/** A clip on the neutral woman in the default outfit, sampled halfway through (loops and one-shots) or at 0 (poses). */
export function clipShot(entry: AssetEntry): CharacterShot | null {
  if (entry.type !== 'clip' || !entry.clip || entry.clip.kind === 'overlay') return null;
  const shot = neutral('female', DEFAULT_OUTFIT_IDS);
  shot.clipId = entry.id;
  shot.time = entry.clip.kind === 'pose' ? 0 : entry.clip.duration / 2;
  return shot;
}

/** Camera direction (unit vector from the subject toward the camera): slightly right of front, slightly above. */
export const SHOT_AZIMUTH_DEG = 16;
export const SHOT_ELEVATION_DEG = 7;
export const SHOT_FOV_DEG = 26;

export interface Framing {
  target: [number, number, number];
  distance: number;
  direction: [number, number, number];
}

/**
 * Camera placement for a box (min, max) so it fills the frame (with `margin` around it) at the given aspect
 * (width / height). The same rule for every thumbnail, so they all share the framing.
 */
export function frameBox(min: readonly number[], max: readonly number[], aspect: number, margin = 1.12): Framing {
  const az = (SHOT_AZIMUTH_DEG * Math.PI) / 180;
  const el = (SHOT_ELEVATION_DEG * Math.PI) / 180;
  const direction: [number, number, number] = [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)];
  const size = [0, 1, 2].map((i) => Math.max(1e-3, (max[i] ?? 0) - (min[i] ?? 0)));
  const target: [number, number, number] = [0, 1, 2].map((i) => ((min[i] ?? 0) + (max[i] ?? 0)) / 2) as [number, number, number];
  const tanV = Math.tan(((SHOT_FOV_DEG * Math.PI) / 180) / 2);
  const tanH = tanV * aspect;
  const width = Math.hypot(size[0]!, size[2]!) * 0.85;
  const depth = Math.max(size[0]!, size[2]!) / 2;
  const distance = Math.max((size[1]! * margin) / 2 / tanV, (width * margin) / 2 / tanH) + depth;
  return { target, distance, direction };
}
