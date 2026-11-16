// Viewport modes (SPEC §34.5, LGT2; replaces the Editor and Preview rows of §4.6 and B4's HQ toggle):
// - Solid: headlight + flat fill, no shadows, no post. Fast editing.
// - Preview (default): the real lights, shadows with adaptive quality, AO, tone mapping and bloom at half resolution.
// - Final: the exact settings of the chosen export quality (full shadows, full post: white balance, bloom, grading,
//   vignette and grain), light icons hidden. Image and video exports always render as Final.
// Viewport state only (never saved). PERF1: moved to src/quality (the store is src/quality/store.ts; viewport/modes.ts
// re-exports this table).
import type { RenderQuality } from '../export/quality.ts';

export const VIEWPORT_MODES = ['solid', 'preview', 'final'] as const;
export type ViewportMode = (typeof VIEWPORT_MODES)[number];

export const DEFAULT_VIEWPORT_MODE: ViewportMode = 'preview';
/** Final's export quality until the user picks one (PERF10: Full, the export default). */
export const DEFAULT_FINAL_QUALITY: RenderQuality = 'high';

export const MODE_LABELS: Readonly<Record<ViewportMode, string>> = { solid: 'Solid', preview: 'Preview', final: 'Final' };

export const MODE_HINTS: Readonly<Record<ViewportMode, string>> = {
  solid: 'Solid: headlight and flat fill, no shadows or post effects (fast editing)',
  preview: 'Preview: real lights, adaptive shadows, AO, tone mapping and half-resolution bloom',
  final: 'Final: the exact look of a render at the chosen quality (white balance, grading, vignette, grain)',
};

/** What a mode turns on, before quality presets and the adaptive ladder refine it. */
export interface ModeFeatures {
  /** The real light entities and the environment (false: headlight + flat fill). */
  lights: boolean;
  shadows: boolean;
  /** The post stack (AO, tone mapping, bloom, SMAA). */
  post: boolean;
  /** Bloom resolution scale (0.5 = half). */
  bloomScale: number;
  /** White balance, grading, vignette and grain of the camera. */
  look: boolean;
  /** Light and emitter icons. */
  helpers: boolean;
}

export const MODE_FEATURES: Readonly<Record<ViewportMode, ModeFeatures>> = {
  solid: { lights: false, shadows: false, post: false, bloomScale: 0, look: false, helpers: true },
  preview: { lights: true, shadows: true, post: true, bloomScale: 0.5, look: false, helpers: true },
  final: { lights: true, shadows: true, post: true, bloomScale: 1, look: true, helpers: false },
};
