// The editor's quality profile (PERF1, SPEC §45.1; the rules of SPEC §9.5, §15, §34.5): Solid / Preview / Final, the
// adaptive rungs of Preview and Solid (PERF9: engaged by the cost controller, rungs.ts) and Final at the chosen export
// quality. The tier (idle / interacting / playing) and the editor performance settings are inputs so every editor
// reduction lives here and nowhere else. PERF9 (SPEC §45.9): viewport Final is progressive: while the user interacts
// or plays it draws at Preview cost with the Final look (grading, vignette, grain, no icons) and the exact Final frame
// once idle. Pure, React-free.
import { TRIANGLE_BUDGET } from '../character/subdiv/lod.ts';
import { QUALITY_PRESETS, type RenderQuality } from '../export/quality.ts';
import { type DprCapSetting, type GpuClass, resolveDprCap } from './gpu.ts';
import { MODE_FEATURES, type ViewportMode } from './modes.ts';
import { MAX_PIXEL_RATIO, NEUTRAL_FIELDS, presetProfile, type QualityProfile, styledProfile } from './profile.ts';
import type { StyleId } from '../style/registry.ts';
import { viewportStyle } from '../style/resolve.ts';
import { applyRungs, ladderRungs, qualityRungs, rungLabels } from './rungs.ts';

/** PERF9: the number of engaged rungs (the pinned level n = the first n rungs of the ladder). */
export type AdaptiveLevel = number;
/** PERF9: the built-in ladder's length (later batches' rungs extend qualityRungs()). */
export const ADAPTIVE_MAX: AdaptiveLevel = qualityRungs().length;

/** What each pinned level adds (perf HUD): 'full', then each built-in rung. */
export const ADAPTIVE_STEPS: readonly string[] = rungLabels();

/**
 * PERF2 (SPEC §45.2): the editor's shadow work. Characters cast from their level-0 cages, maps re-render only when a
 * caster or its light moved, a cube map counts its 6 renders in the budget, is 512² and renders every other frame
 * while playing, character shadow passes are culled by bone bounds, and lights keep their allocation. HOUSE3: in a house
 * only a lamp in the rooms in view may cast the lamp shadow, and only the rooms in view and their neighbours cast.
 */
export const EDITOR_SHADOWS = {
  shadowCaching: true, shadowCasters: 'cage', cubeShadowCost: 6, lampShadowMap: 512, cubeUpdateEvery: 2, shadowCulling: true,
  stableLights: true, houseLampShadows: 'visible', houseShadowCasters: 'near',
} as const satisfies Partial<QualityProfile>;

/**
 * PERF3 (SPEC §45.3): the editor's pass savings. Physical glass draws as thin glass (no transmission pre-pass), N8AO
 * never switches to its transparency-aware mode, the particle depth only runs while a cloud is on screen (composer
 * depth or a cheap prepass) and look-through scissors the scene render to the camera frame.
 */
export const EDITOR_PASSES = {
  transmission: 'thin', aoTransparency: false, particleDepth: 'editor', frameScissor: true,
} as const satisfies Partial<QualityProfile>;

/**
 * PERF4 (SPEC §45.4): the editor's character detail. The automatic rule stops at level 1 (chosen by on-screen pixels;
 * the per-character Detail = High still shows level 2), characters whose inputs did not change keep their subdivision
 * textures, smooth levels drop every hidden triangle from their index (editor shadows come from the cages) and
 * character meshes are culled with posed-bone bounds.
 */
export const EDITOR_DETAIL = {
  subdivMaxLevel: 1, subdivSkipUnchanged: true, compactIndex: 'all', characterCulling: true, foldDetail: 'fade',
} as const satisfies Partial<QualityProfile>;

/**
 * PERF6 (SPEC §45.6): the editor's simulation savings. The live blanket follows the 30 Hz bake while playing, skips
 * its heightfield behind a baked cloth unless something needs it, and rebuilds the parametric stand-in's field at a
 * 2 mm tolerance and 30 Hz while playing. Never inside a host's steps (renders, scans, cloth recording).
 * PERF7 (SPEC §45.7): the spring windows refine progressively (at most a few new pose samples a frame, the last
 * offsets held meanwhile) and characters whose inputs did not change keep their last pose.
 * QR12 (SPEC §43.12): soft furniture re-deforms at most every 1/30 s of scene time while playing.
 * ANIME1 (SPEC §46.1): a Pose-tab clip swap crossfades in on the frame clock ('live'; renders and Final idle: 'scene').
 */
export const EDITOR_SIMULATION = {
  blanket: 'editor', springs: 'progressive', poseSkipUnchanged: true, softFurniture: 'editor', characterClock: 'live',
} as const satisfies Partial<QualityProfile>;

/**
 * PERF5 (SPEC §45.5): the interaction tier, while the user orbits, drags a gizmo or a slider, scrubs or flies (every
 * mode; renders never see it). A lower pixel ratio, AO off, bloom, DOF and the skin subsurface blur skip their work
 * (they stay mounted: no recompile), shadow maps only follow the dragged entity and the spring windows keep their last
 * offsets. About 250 ms after release the full profile draws one complete frame (src/quality/interaction.ts).
 * ANIME4 (SPEC §46.5): in Anime only the characters keep their ink outlines while interacting. ANIME5: the edge lines
 * are detected at INTERACTION_EDGE_SCALE (editorProfile).
 */
export const EDITOR_INTERACTION = {
  ao: false, effectsMuted: true, shadowFreeze: true, springs: 'frozen', animeOutlines: 'characters',
} as const satisfies Partial<QualityProfile>;
/** PERF5: the interaction tier's render scale (times the mode's and the ladder's). */
export const INTERACTION_SCALE = 0.75;
/** ANIME5 (SPEC §46.5): the anime edge detection's resolution scale while interacting (at most; a rung may lower it). */
export const INTERACTION_EDGE_SCALE = 0.75;

/** ANIME5: the editor's anime edge pass (Preview and Solid): crease directions from the 4-direction depth kernel. */
export const EDITOR_ANIME = { animeEdgeNormals: 'depth' } as const satisfies Partial<QualityProfile>;

/** PERF2: Preview's shadow budget in shadow renders (sun + key + one lamp cube = 8). */
export const PREVIEW_SHADOW_RENDERS = 8;

/** PERF1: what the user is doing (PERF5 sets interacting while dragging or orbiting, playing during playback). */
export type EditorTier = 'idle' | 'interacting' | 'playing';
export const EDITOR_TIERS: readonly EditorTier[] = ['idle', 'interacting', 'playing'];

/** The viewport mode and the export quality Final shows. */
export interface EditorView {
  mode: ViewportMode;
  finalQuality: RenderQuality;
  /** ANIME2: the viewport style chosen in the toolbar (absent = Standard; Solid always draws Standard). */
  style?: StyleId;
}

/** ANIME2: the editor's anime key shadow map (Preview and Solid; Final takes the render's). */
export const EDITOR_ANIME_KEY_SHADOW_MAP = 2048;

/** PERF9: the battery saver: off, always on, or on while the device runs on battery (Battery Status API). */
export type BatterySaver = 'off' | 'on' | 'auto';

/** PERF1: editor performance settings (PERF9: the Performance settings dialog); never read by renders. */
export interface EditorPerfSettings {
  /** Largest editor pixel ratio. */
  maxPixelRatio: number;
  /** PERF3: the device pixel ratio cap of Preview and Solid ('auto': 1 on integrated GPUs, 1.25 otherwise). */
  dprCap: DprCapSetting;
  /** PERF5: draw only when something changed (off: a frame every display refresh, as before PERF5). */
  demandFrames?: boolean;
  /** PERF5: the cheap interaction tier while dragging or orbiting (off: full quality while interacting). */
  interactionTier?: boolean;
  /** PERF9: the frame rate the adaptive controller keeps (frame cost budget 1000 / targetFps ms). */
  targetFps?: number;
  /** PERF9: the cost controller may engage rungs (off: always full Preview quality). */
  adaptive?: boolean;
  /** PERF9: battery saver (30 fps cap and target, pixel ratio 1). */
  batterySaver?: BatterySaver;
  /** PERF9: viewport Final draws Preview-cost frames while interacting or playing, the exact frame when idle. */
  progressiveFinal?: boolean;
}

/** PERF9: the target frame rates the settings offer (SPEC §45 budgets: at least 30 fps editing). */
export const TARGET_FPS_CHOICES: readonly number[] = [24, 30, 45, 60];
export const DEFAULT_TARGET_FPS = 30;
/** PERF9: the battery saver's frame cap and largest target. */
export const BATTERY_FPS = 30;
/** PERF9: the battery saver's device pixel ratio cap. */
export const BATTERY_DPR = 1;

export const DEFAULT_EDITOR_SETTINGS: Readonly<EditorPerfSettings> = {
  maxPixelRatio: MAX_PIXEL_RATIO, dprCap: 'auto', demandFrames: true, interactionTier: true, targetFps: DEFAULT_TARGET_FPS,
  adaptive: true, batterySaver: 'off', progressiveFinal: true,
};

/** Pure: true while the battery saver applies (`onBattery`: the device reports it is discharging). */
export function batterySaverActive(settings: Readonly<EditorPerfSettings>, onBattery: boolean): boolean {
  const mode = settings.batterySaver ?? 'off';
  return mode === 'on' || (mode === 'auto' && onBattery);
}

/** Pure: the frame rate the controller keeps (the battery saver lowers it to BATTERY_FPS at most). */
export function targetFpsOf(settings: Readonly<EditorPerfSettings>, onBattery: boolean): number {
  const target = Math.max(10, Math.min(240, settings.targetFps ?? DEFAULT_TARGET_FPS));
  return batterySaverActive(settings, onBattery) ? Math.min(target, BATTERY_FPS) : target;
}

/** Pure: the level after `steps` moves down the ladder (negative = back up), clamped to 0..the registered rungs. */
export function stepAdaptive(level: AdaptiveLevel, steps: number): AdaptiveLevel {
  return Math.max(0, Math.min(qualityRungs().length, Math.round(level) + Math.round(steps)));
}

/** PERF9: what the adaptive state is: a pinned level (the first n rungs) or the engaged rung ids. */
export type AdaptiveInput = AdaptiveLevel | readonly string[];

function engagedRungs(adaptive: AdaptiveInput): readonly string[] {
  return typeof adaptive === 'number' ? ladderRungs(adaptive) : adaptive;
}

/** PERF9: what progressive Final keeps of the Final look while it draws at Preview cost. */
export const FINAL_LOOK = { mode: 'final', helpers: false, lookFx: true } as const satisfies Partial<QualityProfile>;

/**
 * Pure: the editor's profile. Final ignores the rungs (PERF9: unless it is progressive and the user interacts or plays:
 * then Preview's profile with the Final look); Solid has no lights, shadows or post. `gpu` picks the automatic DPR
 * cap (PERF3). PERF5: the interacting tier applies EDITOR_INTERACTION on top of any mode. PERF9: `onBattery` turns
 * the 'auto' battery saver on (frame cap, pixel ratio 1).
 */
export function editorProfile(
  view: EditorView, tier: EditorTier, adaptive: AdaptiveInput, settings: Readonly<EditorPerfSettings> = DEFAULT_EDITOR_SETTINGS,
  gpu: GpuClass = 'unknown', onBattery = false,
): QualityProfile {
  if (view.mode === 'final' && tier !== 'idle' && settings.progressiveFinal !== false) {
    return { ...editorProfile({ ...view, mode: 'preview' }, tier, adaptive, settings, gpu, onBattery), ...FINAL_LOOK };
  }
  const engaged = view.mode === 'final' || settings.adaptive === false ? [] : engagedRungs(adaptive);
  let base = applyRungs(styledProfile(modeProfile(view, settings, gpu), viewportStyle(view.mode, view.style ?? 'standard')), engaged);
  if (batterySaverActive(settings, onBattery)) {
    base = { ...base, frameCap: BATTERY_FPS, ...(view.mode === 'final' ? {} : { dprCap: Math.min(base.dprCap, BATTERY_DPR) }) };
  }
  if (tier !== 'interacting' || settings.interactionTier === false) return base;
  return {
    ...base, ...EDITOR_INTERACTION, renderScale: base.renderScale * INTERACTION_SCALE,
    animeEdgeScale: Math.min(base.animeEdgeScale, INTERACTION_EDGE_SCALE),
  };
}

function modeProfile(view: EditorView, settings: Readonly<EditorPerfSettings>, gpu: GpuClass): QualityProfile {
  const editorFields = { maxPixelRatio: settings.maxPixelRatio, demandFrames: settings.demandFrames ?? true };
  if (view.mode === 'final') {
    const preset = QUALITY_PRESETS[view.finalQuality];
    return { ...presetProfile(preset, preset.supersample), ...editorFields };
  }
  const passes = { ...EDITOR_PASSES, dprCap: resolveDprCap(settings.dprCap ?? 'auto', gpu) };
  if (view.mode === 'solid') {
    return {
      ...NEUTRAL_FIELDS, ...editorFields, ...EDITOR_SHADOWS, ...passes, ...EDITOR_DETAIL, ...EDITOR_SIMULATION, ...EDITOR_ANIME,
      mode: 'solid', lights: false, shadows: false, post: false, bloomScale: 0, helpers: true, ao: false, aoQuality: 'performance',
      aoHalfRes: true, sunShadowMap: 1024, keyShadowMap: 1024, lampShadow: false, shadowBudget: 0, smaa: false,
      renderScale: 1, dof: false, lookFx: false, subsurface: 0, subdivBudget: TRIANGLE_BUDGET,
      animeKeyShadowMap: EDITOR_ANIME_KEY_SHADOW_MAP,
    };
  }
  return {
    ...NEUTRAL_FIELDS, ...editorFields, ...EDITOR_SHADOWS, ...passes, ...EDITOR_DETAIL, ...EDITOR_SIMULATION, ...EDITOR_ANIME,
    mode: 'preview',
    lights: true,
    shadows: true,
    post: true,
    bloomScale: MODE_FEATURES.preview.bloomScale,
    helpers: true,
    ao: true,
    aoQuality: 'medium',
    aoHalfRes: true,
    sunShadowMap: null,
    keyShadowMap: 2048,
    lampShadow: true,
    shadowBudget: PREVIEW_SHADOW_RENDERS,
    smaa: true,
    renderScale: 1,
    dof: true,
    lookFx: false,
    subsurface: 0.5,
    subdivBudget: TRIANGLE_BUDGET,
    animeKeyShadowMap: EDITOR_ANIME_KEY_SHADOW_MAP,
  };
}
