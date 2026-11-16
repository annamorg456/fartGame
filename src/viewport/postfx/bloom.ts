// Bloom (SPEC §34.4, LGT2): postprocessing's mipmap-blur bloom on HDR luminance, before tone mapping. Only
// scene-linear values above about 1 glow (lamp shades, TV screens, emissive particles with colors above 1.0, §22),
// so a normally lit frame is never washed out. The strength comes from the camera's look (subtle by default);
// Preview renders it at half resolution, Final and renders at full.
import { DEFAULT_CAMERA_LOOK } from '../../cameras/model.ts';

export interface BloomParams {
  intensity: number;
  luminanceThreshold: number;
  luminanceSmoothing: number;
  radius: number;
}

/** Luminance (linear HDR) where bloom starts. */
export const BLOOM_THRESHOLD = 1;

/** Effect params for a camera bloom strength 0–1 (0 = off). */
export function bloomParams(strength: number = DEFAULT_CAMERA_LOOK.bloom): BloomParams {
  const s = Math.min(1, Math.max(0, strength));
  return { intensity: s * 2, luminanceThreshold: BLOOM_THRESHOLD, luminanceSmoothing: 0.3, radius: 0.55 + s * 0.25 };
}
