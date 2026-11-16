// The render profile (PERF1, SPEC §45.1): what an offline render (still, video, path trace) uses for its whole
// duration. Built only here, from the render's quality preset alone: no editor mode, tier, adaptive level or setting
// can reach it. Every editor-only field is at its full-quality or exact value. Pure, React-free.
import type { QualityPreset } from '../export/quality.ts';
import { presetProfile, type QualityProfile, styledProfile } from './profile.ts';
import type { StyleId } from '../style/registry.ts';

declare const RENDER_BRAND: unique symbol;

/** A profile only renderProfile() builds (the type brand stops editor profiles being passed as render profiles). */
export type RenderProfile = Readonly<QualityProfile> & { readonly [RENDER_BRAND]: true };

const built = new WeakSet<object>();

/**
 * Pure: the render profile of a preset (pixel ratio 1, the preset's character detail and motion blur). ANIME2: in the
 * job's style (default Standard).
 */
export function renderProfile(preset: QualityPreset, style: StyleId = 'standard'): RenderProfile {
  const profile: QualityProfile = styledProfile({
    ...presetProfile(preset, 1),
    pixelRatio: 1,
    motionBlurSamples: preset.motionBlurSamples,
    particleDepthScale: 0.5,
  }, style);
  const frozen = Object.freeze(profile);
  built.add(frozen);
  return frozen as RenderProfile;
}

/** True for objects built by renderProfile() (runtime check behind the type brand). */
export function isRenderProfile(value: unknown): value is RenderProfile {
  return typeof value === 'object' && value !== null && built.has(value);
}
