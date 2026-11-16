// The bake window of a blanket's cloth (SPEC §49.2, follow-up #45): the cloth is recorded and baked over
// [from, from + MAX_BAKE_SECONDS] (clipped to the timeline: inputs.ts `frameCount`), settled at `from`; bake frame f is
// scene time from + f / 30, and outside the window the parametric blanket (§28) shows. `from` comes from the optional
// `BlanketParams.bakeFrom`, snapped to the 30 Hz grid so bake frames sit on scene frames; absent = 0, which is exactly
// the old range (frames 0 … min(duration, 120 s) × 30). Pure.
import { CLOTH_FPS } from './inputs.ts';

/** Where a blanket's bake starts (scene seconds, on the 30 Hz grid, inside [0, duration]); 0 when unset. */
export function bakeStart(bakeFrom: number | undefined, duration: number): number {
  if (bakeFrom === undefined || !Number.isFinite(bakeFrom) || bakeFrom <= 0) return 0;
  const end = Number.isFinite(duration) ? Math.max(0, duration) : 0;
  return Math.round(Math.min(bakeFrom, end) * CLOTH_FPS) / CLOTH_FPS;
}

/** Scene time of bake frame f. */
export const bakeTimeOf = (f: number, from: number): number => from + f / CLOTH_FPS;

/** Bake frame value (fractional) at scene time t; negative before the window. */
export const bakeFrameOf = (t: number, from: number): number => (t - from) * CLOTH_FPS;

/** True when a bake frame value lies inside a bake of `frames` frames (the playback test). */
export const inBake = (frame: number, frames: number): boolean => frame >= -1e-6 && frame <= frames - 1 + 1e-6;

/** The scene seconds a bake covers: [from, from + (frames − 1) / 30]. */
export function bakeRange(from: number, frames: number): { from: number; to: number } {
  return { from, to: bakeTimeOf(Math.max(0, frames - 1), from) };
}
