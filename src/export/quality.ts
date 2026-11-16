// Render quality presets (SPEC §27, B15): what an offline render uses for shadows, AO, anti-aliasing, depth of field,
// motion blur and particles. Images render with High minus motion blur (§13.1). The viewport applies a preset while
// an offline render runs (PERF1: the render profile of src/quality/render.ts, for the whole render). Pure data, unit-tested.
// SMOOTH1: each preset also says how smooth characters render (Character detail, SPEC §5.9).
// PERF10 (SPEC §45.10): High is the full visual quality and every export's default; Standard and Draft are drafts
// (labeled so). A video picks a speed (VideoSpeed): only the drafts lower the look.
import { defaultRenderDetail, type RenderDetail } from '../character/subdiv/lod.ts';

export type RenderQuality = 'draft' | 'standard' | 'high';

export interface QualityPreset {
  label: string;
  /** Sun and key shadow map size (px²). */
  shadowMap: 1024 | 2048 | 4096;
  /** Shadow maps allowed at once (a point light counts 2; SPEC §34.2). */
  shadowBudget: number;
  lampShadow: boolean;
  ao: 'off' | 'medium' | 'high';
  /** SMAA in every preset; High also averages jittered sub-samples (accumulation AA). */
  aa: 'smaa' | 'accumulate';
  /** Jittered sub-samples per frame for accumulation AA (1 = none). */
  aaSamples: number;
  dof: boolean;
  /** Sub-frame motion blur samples (R1; images never use it). 0 = off. */
  motionBlurSamples: number;
  /** Particle resolution scale (Draft draws them at half resolution, R1). */
  particleScale: number;
  /** Render-time vignette and grain of the camera (§34.4). */
  lookFx: boolean;
  /** Supersampling target of stills (render scale before the downsample; capped by GPU limits, image.ts). */
  supersample: number;
  /** SMOOTH1: character subdivision (Full = level 2 everywhere, One level up, As editor). */
  characterDetail: RenderDetail;
}

export const QUALITY_PRESETS: Readonly<Record<RenderQuality, QualityPreset>> = {
  draft: {
    label: 'Quick draft', shadowMap: 1024, shadowBudget: 2, lampShadow: false, ao: 'off', aa: 'smaa', aaSamples: 1, dof: false,
    motionBlurSamples: 0, particleScale: 0.5, lookFx: true, supersample: 1, characterDetail: defaultRenderDetail('draft'),
  },
  standard: {
    label: 'Fast draft', shadowMap: 2048, shadowBudget: 4, lampShadow: true, ao: 'medium', aa: 'smaa', aaSamples: 1, dof: true,
    motionBlurSamples: 0, particleScale: 1, lookFx: true, supersample: 1, characterDetail: defaultRenderDetail('standard'),
  },
  high: {
    label: 'Full', shadowMap: 4096, shadowBudget: 8, lampShadow: true, ao: 'high', aa: 'accumulate', aaSamples: 8, dof: true,
    motionBlurSamples: 8, particleScale: 1, lookFx: true, supersample: 2, characterDetail: defaultRenderDetail('high'),
  },
};

export const QUALITY_ORDER: readonly RenderQuality[] = ['draft', 'standard', 'high'];

/** The preset a still image renders with: the quality's settings minus motion blur (High by default, §13.1). */
export function stillQuality(quality: RenderQuality = 'high'): QualityPreset {
  // SMOOTH1: images always render characters at full detail.
  return { ...QUALITY_PRESETS[quality], motionBlurSamples: 0, characterDetail: 'full' };
}

/** A video quality with the dialog's Character detail (null/undefined = the quality's default). */
export function videoQuality(quality: VideoQuality, detail?: RenderDetail | null): QualityPreset {
  const preset = videoPreset(quality);
  return detail ? { ...preset, characterDetail: detail } : preset;
}

/** Relative render cost of a Character detail (more triangles per sample; SPEC §27 cost honesty). */
export const DETAIL_COST: Readonly<Record<RenderDetail, number>> = { full: 1.25, up: 1.1, editor: 1 };

/**
 * Sub-samples per output frame: the motion-blur samples when blur is on (they also anti-alias), else the jittered
 * AA samples. PERF10 (SPEC §45.10): 4K keeps every sample (full quality; the estimate shows the time).
 */
export function samplesPerFrame(preset: QualityPreset, _width: number, _height: number): number {
  const base = preset.motionBlurSamples > 0 ? preset.motionBlurSamples : preset.aa === 'accumulate' ? preset.aaSamples : 1;
  return Math.max(1, base);
}

/**
 * PERF10 (SPEC §45.10): what a video render trades for time. 'full' (the default) is High: the full look with 8
 * sub-samples (motion blur and accumulation anti-aliasing). The drafts are labeled as drafts: 'single' keeps the full
 * look with one sample per frame (no sub-frame motion blur: fast camera turns get the whip streak), 'lower' is the old
 * Standard (smaller shadows, medium AO, characters one level up). The dialog's Preview render uses Draft ('preview').
 */
export type VideoSpeed = 'full' | 'single' | 'lower';
export type VideoQuality = VideoSpeed | 'preview';

export const DEFAULT_VIDEO_SPEED: VideoSpeed = 'full';

export const VIDEO_SPEEDS: ReadonlyArray<{ id: VideoSpeed; label: string; hint: string }> = [
  { id: 'full', label: 'Full quality', hint: 'Full shadows, AO and character detail; 8 samples per frame (motion blur, anti-aliasing)' },
  { id: 'single', label: 'Draft: 1 sample', hint: 'The full look with one sample per frame: no motion blur, faster' },
  { id: 'lower', label: 'Draft: lower detail', hint: 'Smaller shadows, medium AO, less character detail and one sample: fastest' },
];

/** The preset of a video quality (before the dialog's Character detail). */
export function videoPreset(quality: VideoQuality): QualityPreset {
  if (quality === 'full') return QUALITY_PRESETS.high;
  if (quality === 'single') {
    return { ...QUALITY_PRESETS.high, label: 'Draft: 1 sample', aa: 'smaa', aaSamples: 1, motionBlurSamples: 0 };
  }
  return quality === 'lower' ? QUALITY_PRESETS.standard : QUALITY_PRESETS.draft;
}

/** True for the speed choices that lower the look or the samples (shown as drafts). */
export const isDraftVideo = (quality: VideoQuality): boolean => quality !== 'full';
