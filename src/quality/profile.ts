// The quality profile (PERF1, SPEC §45.1): every setting the editor might reduce, in one plain object. The editor
// resolves one from its mode, interaction tier, adaptive level and settings (editor.ts); an offline render resolves
// one from its preset (render.ts) and uses it for its whole duration. A new editor-only reduction is a field here
// whose render value is full quality or exact; consumers read the resolved profile (store.ts), never the editor's
// state. Pure, React-free.
import type { CharacterClock } from '../animation/mixer/time.ts';
import type { SpringMode } from '../character/springs/poseRing.ts';
import { type RenderDetail, TRIANGLE_BUDGET } from '../character/subdiv/lod.ts';
import type { QualityPreset } from '../export/quality.ts';
import { LAMP_SHADOW_MAP } from '../rooms/lighting/resolve.ts';
import { MODE_FEATURES, type ViewportMode } from './modes.ts';
import type { StyleId } from '../style/registry.ts';
import type { OutlineScope } from '../style/outline.ts';

export interface QualityProfile {
  /** LGT2: the mode in effect (an offline render is Final). */
  mode: ViewportMode;
  /** LGT2: the real lights and environment (Solid: headlight + flat fill). */
  lights: boolean;
  /** LGT2: shadow maps at all (Solid: none). */
  shadows: boolean;
  /** LGT2: the post stack is mounted (Solid: no post). */
  post: boolean;
  /** LGT2: bloom resolution scale (Preview half, Final full). */
  bloomScale: number;
  /** LGT2: light and emitter icons (hidden in Final and renders). */
  helpers: boolean;
  ao: boolean;
  aoQuality: 'performance' | 'medium' | 'high';
  aoHalfRes: boolean;
  /** Overrides the preset's sun shadow map size (null = the preset's). */
  sunShadowMap: number | null;
  keyShadowMap: number;
  lampShadow: boolean;
  /**
   * LGT1 (SPEC §34.2): shadow maps allowed, a point light counting `cubeShadowCost`: Final's preset (8 in High) with a
   * cube as 2; PERF2: Preview counts shadow renders (a cube is 6) and allows 8, 2 when adapting.
   */
  shadowBudget: number;
  /** PERF2: what a point light's cube map counts in the shadow budget (renders: 2 as in LGT1; Preview: its 6 renders). */
  cubeShadowCost: number;
  /** PERF2: a point lamp's cube map size (renders: LAMP_SHADOW_MAP 1024; Preview: 512). */
  lampShadowMap: number;
  /** PERF2: while playing, a cube map renders at most every n-th frame (renders: 1; Preview: 2). Needs shadowCaching. */
  cubeUpdateEvery: number;
  /** PERF2: shadow passes cull characters with bone bounds (renders: off, every caster drawn as before). */
  shadowCulling: boolean;
  /**
   * PERF2: stable light allocation: lights stay mounted when hidden and shadow maps stay allocated when a light drops out
   * of the budget (its shadow intensity goes to 0), so switching lights never recompiles materials (renders: off).
   */
  stableLights: boolean;
  smaa: boolean;
  /** Multiplies the device pixel ratio (2 = supersampling). */
  renderScale: number;
  /** B15: camera depth of field allowed (off in Draft renders). */
  dof: boolean;
  /** Camera look in the post stack: white balance, grading, vignette and grain (Final and offline renders). */
  lookFx: boolean;
  /** SKIN1 (SPEC §39.1): resolution scale of the screen-space skin subsurface blur (0 = off; Preview 0.5, Final 1). */
  subsurface: number;
  /** B18: scene triangle budget of the editor's character subdivision (SMOOTH1 applyBudget). */
  subdivBudget: number;
  /** PERF1: a fixed drawing-buffer pixel ratio (renders: 1), or null for the device ratio × renderScale. */
  pixelRatio: number | null;
  /** PERF1: the largest pixel ratio the editor uses (supersampling stays within GPU limits). */
  maxPixelRatio: number;
  /** PERF1 (SMOOTH1): fixed character detail (renders and Final), or null for the editor's distance rule. */
  characterDetail: RenderDetail | null;
  /**
   * PERF1: highest subdivision level the editor's automatic rule may draw (PERF4: Preview and Solid 1, chosen by
   * on-screen pixels; Final and renders 2 by their fixed Character detail).
   */
  subdivMaxLevel: 0 | 1 | 2;
  /** PERF4: a character whose pass inputs did not change keeps last frame's subdivision textures (renders: off). */
  subdivSkipUnchanged: boolean;
  /**
   * PERF4: what leaves a smooth level's index. 'masked' (renders): triangles every material of the view hides, its
   * shadow materials included (image-identical). 'all' (editor, whose shadows come from the cages): every triangle the
   * view's material hides (pair-masked inner garments too).
   */
  compactIndex: 'masked' | 'all';
  /** PERF4: character meshes get posed-bone bounds and frustum culling in every pass (renders: off, drawn as before). */
  characterCulling: boolean;
  /** PERF1 (R1): sub-frame motion blur samples (renders only; the editor 0). */
  motionBlurSamples: number;
  /** PERF1: shadow maps re-render only when a caster or its light moved (PERF2; renders: off). */
  shadowCaching: boolean;
  /** PERF1: what casts character shadows: the drawn view mesh, or the level-0 cage (PERF2; renders: view). */
  shadowCasters: 'view' | 'cage';
  /** PERF1: transmission materials: physical glass (a pre-pass) or thin glass (PERF3; renders: physical). */
  transmission: 'physical' | 'thin';
  /** PERF1: N8AO may switch to its transparency-aware mode (PERF3; renders: yes). */
  aoTransparency: boolean;
  /** PERF1: resolution scale of the soft-particle depth prepass (0.5 everywhere). */
  particleDepthScale: number;
  /**
   * PERF3: the soft-particle depth. 'exact' (renders, Final): a prepass of the whole scene while any particle mesh is
   * shown. 'editor': only while a cloud is on screen, copied from the composer's depth when it has one, else the
   * prepass at particleDepthScale with the shadow casters only.
   */
  particleDepth: 'exact' | 'editor';
  /**
   * PERF3: the largest device pixel ratio before renderScale (the editor's DPR cap: Preview and Solid 1 on integrated
   * GPUs, 1.25 otherwise, a setting; Final 2 as before; renders use the fixed pixelRatio).
   */
  dprCap: number;
  /** PERF3: look-through scissors the composer's scene render to the camera frame (renders: off). */
  frameScissor: boolean;
  /**
   * PERF1/PERF7: spring windows (FLESH1, HAIR1) over the shared pose ring. 'exact' (renders, Final, host steps) poses
   * every missing sample now; 'progressive' (Preview, Solid) at most a few new samples a frame, newest first, holding
   * the last offsets until the window is complete (then identical); 'frozen' (the interaction tier) keeps them.
   */
  springs: SpringMode;
  /**
   * PERF7: a character whose update inputs (scene time, look-at, pose revision, setters) did not change puts its last
   * full pose back instead of posing again (exact; editor only, renders pose every step).
   */
  poseSkipUnchanged: boolean;
  /** PERF1: the frame loop only draws when something changed (PERF5; renders: every step). */
  demandFrames: boolean;
  /**
   * PERF5: bloom, depth of field and the skin subsurface blur stay mounted but skip their work and blend nothing (the
   * interaction tier; renders: false).
   */
  effectsMuted: boolean;
  /**
   * PERF5: shadow maps render only for a new map, a changed light or a change of the dragged (selected) entities'
   * casters; nothing else moves them (the interaction tier; renders: false). Needs shadowCaching.
   */
  shadowFreeze: boolean;
  /**
   * PERF6: the live blanket. 'exact' (renders, Final, host steps): every frame from the exact frame value and the
   * bodies at BL1's 1e-5 signature tolerance. 'editor': a baked cloth shows the 30 Hz bake frames while playing and
   * skips its heightfield unless trapped gas or the grips need it; the parametric stand-in rebuilds its field at a 2 mm
   * signature tolerance and at most every 1/30 s of scene time while playing.
   */
  blanket: 'exact' | 'editor';
  /** PERF9: depth of field stays mounted but blends nothing (an adaptive rung; renders: false). */
  dofMuted: boolean;
  /**
   * PERF9: the battery saver's frame cap: continuous frames (playback, holds) come at most this often per second
   * (0 = every display refresh; renders: 0, they step their own frames).
   */
  frameCap: number;
  /**
   * HOUSE3 (SPEC §47.4): which lamps of a house may get the lamp shadow. 'visible' (Preview and Solid): only lamps in the
   * rooms in view (the one nearest them); lamps of culled rooms keep lighting without a shadow. 'all' (renders, Final):
   * every lamp, as in a single room.
   */
  houseLampShadows: 'visible' | 'all';
  /**
   * HOUSE3: what casts shadows in a house while cell culling hides rooms from the main view. 'all' (renders, Final):
   * every room (pixels exact). 'near' (Preview and Solid): the rooms in view and the rooms one opening away; farther
   * rooms neither draw nor cast.
   */
  houseShadowCasters: 'near' | 'all';
  /**
   * QR12 (SPEC §43.12): soft furniture deformation (QR8, visual only: the Fit and contacts use the undeformed mesh).
   * 'exact' (renders, Final, paused editor): every frame whose contact primitives changed. 'editor' (Preview, Solid):
   * while playing, a piece is re-deformed at most every 1/30 s of scene time (a moving couch cushion is the costliest
   * per-frame QR refinement with four characters); paused or scrubbing it is exact.
   */
  softFurniture: 'exact' | 'editor';
  /**
   * CLOTH3 (SPEC §40.6): garment fold detail by on-screen size. 'fade' (Preview, Solid) drops folds narrower than about
   * 8 px, like the weaves; 'exact' (renders, Final) keeps them down to about 3 px (anti-aliasing only).
   */
  foldDetail: 'fade' | 'exact';
  /**
   * ANIME1 (SPEC §46.1): what drives a character between scene times. 'scene' (renders, Final idle, measure steps): every
   * frame is a pure function of the scene time t; a Pose-tab clip swap shows its new clip at once (its crossfade is an
   * edit, not a timed event). 'live' (Preview, Solid, progressive Final): the swap crossfades in on the frame clock.
   */
  characterClock: CharacterClock;
  /**
   * ANIME2 (SPEC §46.2): the render style drawn. The editor's is the viewport style (Solid: always 'standard'); a
   * render's is its job's style (`beginRenderSession`). Not a reduction: both sides draw what they were asked for.
   */
  style: StyleId;
  /** ANIME2 (SPEC §46.4): the anime key light's shadow map size (Preview and Solid 2048; Final and renders 4096). */
  animeKeyShadowMap: number;
  /**
   * ANIME4 (SPEC §46.5): which ink outlines (inverted hulls) the Anime style draws. 'all' (renders, the editor idle and
   * playing), 'characters' (the interaction tier and the rung "Outlines on characters only": props, furniture and
   * blankets lose theirs), 'off'. Hulls are shown or hidden, never recompiled.
   */
  animeOutlines: OutlineScope;
  /**
   * ANIME5 (SPEC §46.5): resolution scale of the anime edge pass's line detection (renders and the editor idle 1; the
   * interaction tier 0.75; the rung "Edges at lower resolution" 0.5). A target size only: no recompile.
   */
  animeEdgeScale: number;
  /**
   * ANIME5: where the edge pass's crease lines get their surface direction. 'depth' (Preview, Solid): the depth
   * curvature along 4 directions. 'buffer' (renders, Final): the best source available; the post stack has no normal
   * buffer (a normal render would need the SMOOTH1 vertex stage), so it is the depth curvature along 8 directions.
   * A uniform: no recompile.
   */
  animeEdgeNormals: 'depth' | 'buffer';
}

export type ProfileKey = keyof QualityProfile;
export type { CharacterClock };

/**
 * What each field is: 'visual' only changes pixels; 'data' can change simulation or recorded output (baked or
 * sampled data must stay exact in every measure pass, not only in renders).
 */
export const PROFILE_FIELDS: Readonly<Record<ProfileKey, 'visual' | 'data'>> = {
  mode: 'visual', lights: 'visual', shadows: 'visual', post: 'visual', bloomScale: 'visual', helpers: 'visual', ao: 'visual',
  aoQuality: 'visual', aoHalfRes: 'visual', sunShadowMap: 'visual', keyShadowMap: 'visual', lampShadow: 'visual',
  shadowBudget: 'visual', cubeShadowCost: 'visual', lampShadowMap: 'visual', cubeUpdateEvery: 'visual',
  shadowCulling: 'visual', stableLights: 'visual', smaa: 'visual', renderScale: 'visual', dof: 'visual', lookFx: 'visual', subsurface: 'visual',
  subdivBudget: 'visual', pixelRatio: 'visual', maxPixelRatio: 'visual', characterDetail: 'visual', subdivMaxLevel: 'visual',
  subdivSkipUnchanged: 'visual', compactIndex: 'visual', characterCulling: 'visual',
  motionBlurSamples: 'visual', shadowCaching: 'visual', shadowCasters: 'visual', transmission: 'visual',
  aoTransparency: 'visual', particleDepthScale: 'visual', particleDepth: 'visual', dprCap: 'visual', frameScissor: 'visual',
  springs: 'data', demandFrames: 'visual', effectsMuted: 'visual', shadowFreeze: 'visual', blanket: 'data',
  poseSkipUnchanged: 'data', dofMuted: 'visual', frameCap: 'visual', houseLampShadows: 'visual',
  houseShadowCasters: 'visual', softFurniture: 'visual', foldDetail: 'visual', characterClock: 'data', style: 'visual',
  animeKeyShadowMap: 'visual', animeOutlines: 'visual', animeEdgeScale: 'visual', animeEdgeNormals: 'visual',
};

export const PROFILE_KEYS = Object.keys(PROFILE_FIELDS) as ProfileKey[];

/** Largest device pixel ratio used for supersampling (keeps the drawing buffer within GPU limits). */
export const MAX_PIXEL_RATIO = 3;
/** The device pixel ratio cap before PERF3 (Final in the editor keeps it). */
export const DEVICE_DPR_CAP = 2;

/**
 * PERF10 (SPEC §45.10): the pixel ratio of "Viewport size" exports: the device's, capped at DEVICE_DPR_CAP; never the
 * adaptive ratio, the editor's cap or Final's supersampling. Pure.
 */
export function outputPixelRatio(device: number): number {
  return Math.min(DEVICE_DPR_CAP, device > 0 && Number.isFinite(device) ? device : 1);
}

/** ANIME2: the anime key light's shadow map in Final and renders (the editor's Preview and Solid: 2048). */
export const ANIME_KEY_SHADOW_MAP = 4096;

/**
 * ANIME2 (SPEC §46.3): what a style changes in a profile, on the editor's and the render's side alike (so parity
 * holds): Anime has no skin subsurface pass (the toon skin has no subsurface; part of the style, not a reduction).
 */
export function styledProfile(profile: QualityProfile, style: StyleId): QualityProfile {
  if (style === 'standard') return profile.style === 'standard' ? profile : { ...profile, style };
  return { ...profile, style, subsurface: 0 };
}

/** The fields every profile starts from: full quality, exact, no editor reduction. */
export const NEUTRAL_FIELDS = {
  pixelRatio: null, maxPixelRatio: MAX_PIXEL_RATIO, characterDetail: null, subdivMaxLevel: 2, subdivSkipUnchanged: false,
  compactIndex: 'masked', characterCulling: false, motionBlurSamples: 0,
  cubeShadowCost: 2, lampShadowMap: LAMP_SHADOW_MAP, cubeUpdateEvery: 1, shadowCulling: false, stableLights: false,
  shadowCaching: false, shadowCasters: 'view', transmission: 'physical', aoTransparency: true, particleDepthScale: 0.5,
  particleDepth: 'exact', dprCap: DEVICE_DPR_CAP, frameScissor: false, springs: 'exact', demandFrames: false,
  effectsMuted: false, shadowFreeze: false, blanket: 'exact', poseSkipUnchanged: false, dofMuted: false, frameCap: 0,
  houseLampShadows: 'all', houseShadowCasters: 'all', softFurniture: 'exact', foldDetail: 'exact', characterClock: 'scene',
  style: 'standard', animeKeyShadowMap: ANIME_KEY_SHADOW_MAP, animeOutlines: 'all', animeEdgeScale: 1, animeEdgeNormals: 'buffer',
} as const satisfies Partial<QualityProfile>;

/** Final (and offline renders): a render quality preset's settings at a render scale. */
export function presetProfile(preset: QualityPreset, renderScale: number): QualityProfile {
  const f = MODE_FEATURES.final;
  return {
    ...NEUTRAL_FIELDS,
    mode: 'final', lights: true, shadows: true, post: true, bloomScale: f.bloomScale, helpers: false,
    ao: preset.ao !== 'off', aoQuality: preset.ao === 'high' ? 'high' : 'medium', aoHalfRes: preset.ao !== 'high',
    sunShadowMap: preset.shadowMap, keyShadowMap: preset.shadowMap, lampShadow: preset.lampShadow,
    shadowBudget: preset.shadowBudget, smaa: true, renderScale, dof: preset.dof, lookFx: preset.lookFx, subsurface: 1,
    subdivBudget: TRIANGLE_BUDGET, characterDetail: preset.characterDetail,
  };
}

/** Pure: the fields where two profiles differ (probe notes, tests). */
export function profileDiff(a: QualityProfile, b: QualityProfile): ProfileKey[] {
  return PROFILE_KEYS.filter((key) => !Object.is(a[key], b[key]));
}
