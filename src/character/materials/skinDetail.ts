// Skin detail data (SPEC §39.1, SKIN1): the per-sex bakes and maps of the pipeline's `skin` stage, the per-character
// Finish/Softness params, and the scatter profile derived from the skin tone. Loading is lazy and shared per sex; the
// close-up face texture loads on its own, only when Final mode or a close camera asks for it. No React.
//   skin_maps   RGB: curvature (sqrt(k / 100 m⁻¹)), cavity (1 = open), thickness (0 = thin: ears, nostrils, fingers)
//   skin_zones  RGB: roughness offset (0.5 = none), redness, flush mask
//   skin_detail tiled micro-normal (pores, fine lines), repeat from skin_info.json
//   skin_face   the head UV island at twice the texel density (skin_info.json `faceRect`)
//   skin_makeup follow-up #45: RGB lips, cheeks, upper lids over the same island (stage `makeup`, loaded on first use)
import { Color, NoColorSpace, RepeatWrapping, SRGBColorSpace, type Texture, Vector3 } from 'three';
import { loadImageTexture } from '../../assets/imageDecode.ts';
import { trackLoad } from '../../assets/loadTracker.ts';
import type { BodyAssetSource } from '../body/bodyAsset.ts';
import type { Sex } from '../body/params.ts';

export interface SkinParams {
  /** Matte (0) ↔ dewy (1): oil and sweat sheen. */
  finish: number;
  /** How far light scatters in the skin (0 = firm, 1 = very soft). */
  softness: number;
}

export const DEFAULT_SKIN_PARAMS: Readonly<SkinParams> = { finish: 0.35, softness: 0.5 };

const unit = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback);

/** The character's skin params with defaults and clamping (absent on characters made before SKIN1). */
export function skinParams(skin: Partial<SkinParams> | undefined): SkinParams {
  return { finish: unit(skin?.finish, DEFAULT_SKIN_PARAMS.finish), softness: unit(skin?.softness, DEFAULT_SKIN_PARAMS.softness) };
}

export interface SkinProfile {
  /** Per-channel scatter width (red widest): the terminator wrap and the transmission spread. */
  wrap: [number, number, number];
  /** Tint of light transmitted through thin parts (ears, fingers) in backlight, linear. */
  transmit: [number, number, number];
}

/**
 * Scatter profile per skin tone (sRGB hex): light skin scatters a saturated red, deep skin a warmer, less red glow
 * (melanin absorbs more in the epidermis, so the visible scatter is weaker and browner). Pure.
 */
export function skinProfile(toneHex: string): SkinProfile {
  const c = new Color(toneHex); // linear
  const luma = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  const light = Math.min(1, Math.max(0, (luma - 0.03) / 0.6));
  const lerp = (a: number, b: number): number => Math.round((a + (b - a) * light) * 1000) / 1000;
  return {
    wrap: [lerp(0.45, 0.55), lerp(0.25, 0.22), lerp(0.17, 0.13)],
    transmit: [lerp(0.55, 1.0), lerp(0.2, 0.26), lerp(0.08, 0.1)],
  };
}

/** characters/<sex>/skin_info.json (asset-pipeline/node/skinDetail.ts). */
export interface SkinInfo {
  faceRect: [number, number, number, number];
  detailRepeat: number;
}

export interface SkinDetail {
  maps: Texture;
  zones: Texture;
  detail: Texture;
  info: SkinInfo;
}

function parseInfo(raw: unknown): SkinInfo {
  const o = raw as { faceRect?: unknown; detailRepeat?: unknown };
  const rect = Array.isArray(o.faceRect) && o.faceRect.length === 4 && o.faceRect.every((v) => typeof v === 'number')
    ? (o.faceRect as [number, number, number, number]) : null;
  if (!rect || typeof o.detailRepeat !== 'number') throw new Error('skin_info.json is malformed');
  return { faceRect: rect, detailRepeat: o.detailRepeat };
}

/**
 * A texture laid out like the glTF body textures (no vertical flip); data textures stay linear. PERF10: reported to
 * the load tracker, so renders wait for the late skin maps (detail, close-up face). PERF11: decoded off the main thread.
 */
async function loadTexture(url: string, color: boolean): Promise<Texture> {
  const texture = await trackLoad(loadImageTexture(url, false));
  texture.flipY = false;
  texture.colorSpace = color ? SRGBColorSpace : NoColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

const detailCache = new Map<string, Promise<SkinDetail | null>>();
const faceCache = new Map<string, Promise<Texture | null>>();

/** The skin bakes and detail map of a body (null when the `skin` stage has not run for it). */
export function loadSkinDetail(source: BodyAssetSource, sex: Sex): Promise<SkinDetail | null> {
  const entry = source.get(`body.${sex}`);
  if (!entry?.files['skin.maps'] || !entry.files['skin.zones'] || !entry.files['skin.detail'] || !entry.files['skin.info']) {
    return Promise.resolve(null);
  }
  const key = source.url(entry, 'skin.maps');
  let pending = detailCache.get(key);
  if (!pending) {
    pending = (async () => {
      const response = await trackLoad(fetch(source.url(entry, 'skin.info')));
      if (!response.ok) throw new Error(`skin_info.json: HTTP ${response.status}`);
      const info = parseInfo(await response.json());
      const [maps, zones, detail] = await Promise.all([
        loadTexture(source.url(entry, 'skin.maps'), false),
        loadTexture(source.url(entry, 'skin.zones'), false),
        loadTexture(source.url(entry, 'skin.detail'), false),
      ]);
      detail.wrapS = RepeatWrapping;
      detail.wrapT = RepeatWrapping;
      detail.anisotropy = 8;
      detail.repeat.set(info.detailRepeat, info.detailRepeat);
      return { maps, zones, detail, info };
    })().catch((error: unknown) => {
      console.warn(`Skin detail for the ${sex} body could not load`, error);
      return null;
    });
    detailCache.set(key, pending);
  }
  return pending;
}

/** The close-up face texture (null when missing or failed); loaded once per sex on first request. */
export function loadSkinFace(source: BodyAssetSource, sex: Sex): Promise<Texture | null> {
  const entry = source.get(`body.${sex}`);
  if (!entry?.files['skin.face']) return Promise.resolve(null);
  const key = source.url(entry, 'skin.face');
  let pending = faceCache.get(key);
  if (!pending) {
    pending = loadTexture(key, true).catch((error: unknown) => {
      console.warn(`Close-up face texture for the ${sex} body could not load`, error);
      return null;
    });
    faceCache.set(key, pending);
  }
  return pending;
}

/** Follow-up #45 (§49.5): the makeup mask (R lips, G cheeks, B upper lids) and the head UV rect it covers. */
export interface MakeupMask {
  texture: Texture;
  rect: SkinInfo['faceRect'];
}

const makeupCache = new Map<string, Promise<MakeupMask | null>>();

/**
 * The body's makeup mask (null when the `makeup` stage has not run, or on failure); loaded once per sex on the first
 * non-zero makeup amount. The texture load starts synchronously, so the load tracker (and a render) sees it at once.
 */
export function loadSkinMakeup(source: BodyAssetSource, sex: Sex): Promise<MakeupMask | null> {
  const entry = source.get(`body.${sex}`);
  if (!entry?.files['skin.makeup']) return Promise.resolve(null);
  const key = source.url(entry, 'skin.makeup');
  let pending = makeupCache.get(key);
  if (!pending) {
    pending = Promise.all([loadTexture(key, false), loadSkinDetail(source, sex)])
      .then(([texture, detail]) => (detail ? { texture, rect: detail.info.faceRect } : null))
      .catch((error: unknown) => {
        console.warn(`Makeup mask for the ${sex} body could not load`, error);
        return null;
      });
    makeupCache.set(key, pending);
  }
  return pending;
}

/** Camera distance (m) to the head under which the close-up face texture is used outside Final. */
export const CLOSE_UP_DISTANCE = 1.4;

/** Whether a character's head is close enough to the camera (or the mode is Final) for the face texture. Pure. */
export function wantsCloseUp(final: boolean, headDistance: number): boolean {
  return final || headDistance < CLOSE_UP_DISTANCE;
}

export const vec3 = (v: readonly [number, number, number], out = new Vector3()): Vector3 => out.set(v[0], v[1], v[2]);
