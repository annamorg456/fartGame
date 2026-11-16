// Viewport quality (SPEC §9.5, §15, §34.5): the viewport mode (LGT2: Solid / Preview / Final, replacing B4's HQ
// toggle) and the adaptive-quality ladder of Preview (AO off → 1024² shadows and no lamp shadow → render scale 0.75).
// Final uses the settings of the chosen export quality (src/export/quality.ts). Viewport state only, never saved.
// B15: while an offline render runs, its quality preset replaces everything and renders as Final.
// B18 (SPEC §15): two more steps for chaos scenes and Iris Xe class GPUs: 4 = smaller character subdivision budget and
// no depth of field, 5 = render scale 0.6 and one shadow map. Level 1 also drops the skin subsurface blur.
// PERF1 (SPEC §45.1): the state and the rules moved to src/quality (one profile, one resolver; renders use the render
// profile for their whole duration). This file binds them to React and keeps the old names for the viewport.
import { useStore } from 'zustand';
import {
  type QualityInput, type QualityProfile, type QualityState, profileFor, qualityActions, qualityStore, resolveProfile,
} from '../../quality/index.ts';

export { ADAPTIVE_MAX, ADAPTIVE_STEPS, type AdaptiveLevel, stepAdaptive } from '../../quality/index.ts';
export type { QualityState } from '../../quality/index.ts';

/** The quality store as a React hook (with getState/setState/subscribe like a zustand `create` store). */
export const useQuality = Object.assign(
  <T>(selector: (state: QualityState) => T): T => useStore(qualityStore, selector),
  qualityStore,
);

/** PERF1: the settings are the quality profile (kept as an alias for the viewport's call sites). */
export type QualitySettings = QualityProfile;

/** Pure: what the viewport renders for a quality state (tests). A render session's profile wins. */
export function qualitySettings(state: QualityInput): QualitySettings {
  return profileFor(state);
}

export const quality = qualityActions;

/** Hook: the profile in effect (the render session's while a render runs). */
export function useQualitySettings(): QualitySettings {
  return useStore(qualityStore, resolveProfile);
}

/** Hook: one value of the profile in effect. */
export function useProfileValue<T>(select: (profile: QualityProfile) => T): T {
  return useStore(qualityStore, (state) => select(resolveProfile(state)));
}

/** Non-hook read (frame loops). */
export function currentQualitySettings(): QualitySettings {
  return resolveProfile();
}
