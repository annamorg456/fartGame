// Camera model (SPEC §25.1, C1): the camera fields of the document entity, their defaults and presets, and the lens
// math shared by the viewport, the panel and (later) the offline renderer. Pure: no React, no three.js.
import type { Id, Vec3 } from '../document/types.ts';
import type { DollyZoomConstraint } from './dollyZoom.ts';
import type { CameraPath } from './path.ts';

export type CameraAspect = '16:9' | '9:16' | '1:1' | '4:5' | 'custom';
export type ShakeType = 'handheld-subtle' | 'handheld-strong' | 'impact';

export type DofFocus = { type: 'distance'; distance: number } | { type: 'target'; targetId: Id; bone?: string };

export interface CameraDof {
  enabled: boolean;
  focus: DofFocus;
  fStop: number;
}

/** Render-time effects, 0..1 (vignette and grain are previewed in Preview mode; motion blur arrives with R1). */
export interface CameraEffects {
  vignette: number;
  grain: number;
  motionBlur: number;
}

export interface CameraLookAt {
  targetId: Id;
  bone?: string;
  /**
   * QR11: where the target sits in the frame (normalized −1…1, y up; absent = the centre), so a tracked close-up keeps
   * its headroom and look-room on the thirds.
   */
  frame?: [number, number];
  /**
   * The world direction the frame's top leans toward (absent = world up, +Y). A lens that looks almost straight up
   * (his eyes under a girl, Pass Out's sessions) gives one here, so its roll holds when the target crosses overhead.
   */
  up?: Vec3;
}

export interface CameraFollow {
  targetId: Id;
  bone?: string;
  offset: Vec3;
  space: 'world' | 'target';
  /** Seconds of the windowed average (0 = rigid). */
  smoothing: number;
}

export interface CameraShake {
  enabled: boolean;
  type: ShakeType;
  /** Peak rotation in degrees (a little position follows). */
  amplitude: number;
  /** Hz. */
  frequency: number;
  seed: number;
  /** C1 addition: scene time (s) an `impact` burst starts (events bind it in P2). Default 0. */
  triggerAt?: number;
}

/**
 * C2: an impact shake burst (SPEC §25.3) added on top of the camera's own shake. It starts at `t`, or at the time of
 * the event it is bound to (`eventId`: a manual event on any Events row, or a derived cushion trigger); a missing
 * event falls back to `t`.
 */
export interface CameraImpact {
  id: Id;
  t: number;
  eventId?: Id;
  /** Peak rotation in degrees. */
  amplitude: number;
  /** Hz. */
  frequency: number;
  seed: number;
}

/**
 * LGT2 (SPEC §34.4): the camera's look in the post stack. Bloom strength (0–1, subtle by default) and the grading
 * after tone mapping: contrast and saturation (−1…1, 0 = neutral) and warm/cool (−1 = cool … 1 = warm).
 */
export interface CameraLookParams {
  bloom: number;
  contrast: number;
  saturation: number;
  warmth: number;
}

export const DEFAULT_CAMERA_LOOK: Readonly<CameraLookParams> = { bloom: 0.35, contrast: 0, saturation: 0, warmth: 0 };
/** Neutral white balance (no correction) and the slider range (K). */
export const NEUTRAL_WHITE_BALANCE_K = 6500;
export const WHITE_BALANCE_RANGE = [2000, 12000] as const;
export const EXPOSURE_RANGE = [-6, 6] as const;

/** The camera fields of `CameraEntity` (document/types.ts adds the entity base and `kind`). */
export interface CameraParams {
  focalLengthMm: number;
  sensor: { widthMm: 36; heightMm: 24 };
  aspect: CameraAspect;
  near: number;
  far: number;
  rollDeg: number;
  dof: CameraDof;
  effects: CameraEffects;
  /** Part III (§34.4): per-camera look, applied by LGT2 (exposure relative to the preset, keyable). */
  exposureEV: number;
  whiteBalanceK: number;
  /** LGT2: bloom and grading (absent = DEFAULT_CAMERA_LOOK). */
  look?: CameraLookParams;
  lookAt?: CameraLookAt;
  follow?: CameraFollow;
  shake: CameraShake;
  /** C2: spline camera path (§25.6); when enabled it drives the position (and the aim, unless 'camera'). */
  path?: CameraPath;
  /** C2: dolly zoom "keep subject size" constraint (§25.4): computes the focal length inside its range. */
  dollyZoom?: DollyZoomConstraint;
  /** C2: impact bursts, each at a time or bound to an event. */
  impacts?: CameraImpact[];
  /** QR11: made by "Direct this" for this fart marker (running it again replaces the camera). */
  directedFor?: Id;
}

export const FOCAL_PRESETS = [14, 24, 35, 50, 85, 135] as const;
export const FOCAL_RANGE = [8, 300] as const;
export const ASPECTS: readonly CameraAspect[] = ['16:9', '9:16', '1:1', '4:5', 'custom'];
export const F_STOPS = [1.4, 2, 2.8, 4, 5.6, 8, 11, 16] as const;
export const F_STOP_RANGE = [0.95, 22] as const;
export const FOCUS_RANGE = [0.1, 100] as const;
/**
 * Points of a character a camera can aim, focus or follow (look-at, DOF focus, follow): no bone = the face (between
 * the eyes, so a close-up keeps the face sharp), or a bone of the ss-humanoid-v1 rig.
 */
export const TARGET_BONES: ReadonlyArray<{ bone: string | undefined; label: string }> = [
  { bone: undefined, label: 'Face' },
  { bone: 'head', label: 'Head' },
  { bone: 'spine_03', label: 'Chest' },
  { bone: 'pelvis', label: 'Hips' },
];
export const SENSOR = { widthMm: 36, heightMm: 24 } as const;

/** Default impact burst (the `impact` shake preset). */
export const IMPACT_DEFAULTS = { amplitude: 3, frequency: 9 } as const;

export const SHAKE_PRESETS: Readonly<Record<ShakeType, { label: string; amplitude: number; frequency: number }>> = {
  'handheld-subtle': { label: 'Handheld (subtle)', amplitude: 0.35, frequency: 0.6 },
  'handheld-strong': { label: 'Handheld (strong)', amplitude: 1.5, frequency: 1.2 },
  impact: { label: 'Impact', amplitude: 3, frequency: 9 },
};

export function defaultCameraParams(): CameraParams {
  return {
    focalLengthMm: 35,
    sensor: { widthMm: 36, heightMm: 24 },
    aspect: '16:9',
    near: 0.05,
    far: 200,
    rollDeg: 0,
    dof: { enabled: false, focus: { type: 'distance', distance: 3 }, fStop: 2.8 },
    effects: { vignette: 0, grain: 0, motionBlur: 0 },
    exposureEV: 0,
    whiteBalanceK: 6500,
    shake: { enabled: false, type: 'handheld-subtle', ...shakePresetValues('handheld-subtle'), seed: 1 },
  };
}

export function shakePresetValues(type: ShakeType): { amplitude: number; frequency: number } {
  const { amplitude, frequency } = SHAKE_PRESETS[type];
  return { amplitude, frequency };
}

const ASPECT_RATIOS: Readonly<Record<Exclude<CameraAspect, 'custom'>, number>> = {
  '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:5': 4 / 5,
};

/** Width / height of a camera's frame; 'custom' follows the export size. */
export function aspectRatio(aspect: CameraAspect, render: { width: number; height: number }): number {
  if (aspect !== 'custom') return ASPECT_RATIOS[aspect];
  return render.height > 0 ? render.width / render.height : 16 / 9;
}

/** QR11: the preset frame closest to a render size (new cameras match the video). */
export function nearestAspect(render: { width: number; height: number }): Exclude<CameraAspect, 'custom'> {
  const r = render.height > 0 ? render.width / render.height : 16 / 9;
  let best: Exclude<CameraAspect, 'custom'> = '16:9';
  let err = Infinity;
  for (const [a, ratio] of Object.entries(ASPECT_RATIOS) as Array<[Exclude<CameraAspect, 'custom'>, number]>) {
    const e = Math.abs(Math.log(ratio / r));
    if (e < err) {
      err = e;
      best = a;
    }
  }
  return best;
}

const DEG = 180 / Math.PI;

/**
 * Fields of view (degrees) of a focal length on the full-frame sensor. Sensor fit "auto" (as in Blender): the longer
 * side of the frame spans the 36 mm sensor width, so a portrait frame keeps the same lens feel as a landscape one.
 */
export function fieldOfView(focalMm: number, ratio: number): { vertical: number; horizontal: number } {
  const f = Math.max(focalMm, 1e-3);
  const [w, h] = ratio >= 1 ? [SENSOR.widthMm, SENSOR.widthMm / ratio] : [SENSOR.widthMm * ratio, SENSOR.widthMm];
  return { vertical: 2 * Math.atan(h / (2 * f)) * DEG, horizontal: 2 * Math.atan(w / (2 * f)) * DEG };
}

/** The focal length (mm) whose vertical field of view is `vFovDeg` in a frame of `ratio` (inverse of fieldOfView). */
export function focalForVerticalFov(vFovDeg: number, ratio: number): number {
  const h = ratio >= 1 ? SENSOR.widthMm / ratio : SENSOR.widthMm;
  const half = Math.min(Math.max(vFovDeg, 0.1), 179) / 2 / DEG;
  return h / (2 * Math.tan(half));
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The largest centered rectangle of `ratio` inside a viewport (the camera frame; the rest is letterboxed). */
export function frameRect(viewWidth: number, viewHeight: number, ratio: number): Rect {
  if (viewWidth <= 0 || viewHeight <= 0 || ratio <= 0) return { x: 0, y: 0, width: Math.max(viewWidth, 0), height: Math.max(viewHeight, 0) };
  const width = Math.min(viewWidth, viewHeight * ratio);
  const height = width / ratio;
  return { x: (viewWidth - width) / 2, y: (viewHeight - height) / 2, width, height };
}

/**
 * Vertical field of view for the whole viewport so that the camera frame (`frameHeight` px tall inside a viewport
 * `viewHeight` px tall) shows exactly the camera's vertical field of view.
 */
export function viewportFovDeg(cameraVFovDeg: number, frameHeight: number, viewHeight: number): number {
  if (frameHeight <= 0 || viewHeight <= 0) return cameraVFovDeg;
  const half = Math.tan(cameraVFovDeg / 2 / DEG) * (viewHeight / frameHeight);
  return 2 * Math.atan(half) * DEG;
}

/** Safe areas (EBU R 95): action safe 93 %, title safe 90 % of the frame. */
export const SAFE_AREAS = { action: 0.93, title: 0.9 } as const;

/** `rect` shrunk around its center to `fraction` of its size. */
export function insetRect(rect: Rect, fraction: number): Rect {
  const width = rect.width * fraction;
  const height = rect.height * fraction;
  return { x: rect.x + (rect.width - width) / 2, y: rect.y + (rect.height - height) / 2, width, height };
}

/** Circle of confusion of a full-frame sensor (mm), for depth of field. */
export const CIRCLE_OF_CONFUSION_MM = 0.03;

/**
 * Thin-lens depth of field (meters): the nearest and farthest sharp distances when focused at `focusM`.
 * `far` is Infinity at or beyond the hyperfocal distance.
 */
export function depthOfField(focalMm: number, fStop: number, focusM: number): { near: number; far: number } {
  const f = Math.max(focalMm, 1) / 1000;
  const n = Math.max(fStop, 0.5);
  const c = CIRCLE_OF_CONFUSION_MM / 1000;
  const s = Math.max(focusM, f * 1.01);
  const hyperfocal = (f * f) / (n * c) + f;
  const near = (s * (hyperfocal - f)) / (hyperfocal + s - 2 * f);
  const far = s >= hyperfocal ? Infinity : (s * (hyperfocal - f)) / (hyperfocal - s);
  return { near, far };
}

/**
 * Blur strength for the viewport depth-of-field effect: the aperture diameter (focal / f-stop), relative to a
 * 50 mm f/2.8 lens = 1. Wider apertures and longer lenses blur more.
 */
export function bokehScale(focalMm: number, fStop: number): number {
  const aperture = Math.max(focalMm, 1) / Math.max(fStop, 0.5);
  return Math.min(Math.max(aperture / (50 / 2.8), 0.15), 8);
}

export const clampFocal = (mm: number): number =>
  Number.isFinite(mm) ? Math.min(FOCAL_RANGE[1], Math.max(FOCAL_RANGE[0], mm)) : 35;
