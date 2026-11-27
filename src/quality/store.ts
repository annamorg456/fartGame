// The quality state and the one resolver (PERF1, SPEC §45.1). The editor's inputs (mode, Final's quality, adaptive
// level, tier, settings) live here; while an offline render runs, its render profile (`session`) replaces all of them
// for its whole duration. Every consumer reads resolveProfile() (src/viewport/lighting/quality.ts wraps it as hooks),
// never the editor's inputs. Viewport state only, never saved. React-free (zustand/vanilla).
import { createStore } from 'zustand/vanilla';
import { QUALITY_PRESETS, type QualityPreset, type RenderQuality } from '../export/quality.ts';
import {
  type AdaptiveLevel, DEFAULT_EDITOR_SETTINGS, type EditorPerfSettings, type EditorTier, editorProfile, stepAdaptive,
} from './editor.ts';
import { ladderRungs, qualityRungs } from './rungs.ts';
import type { GpuClass } from './gpu.ts';
import { DEFAULT_FINAL_QUALITY, DEFAULT_VIEWPORT_MODE, type ViewportMode } from './modes.ts';
import { profileDiff, type ProfileKey, type QualityProfile } from './profile.ts';
import { isRenderProfile, type RenderProfile, renderProfile } from './render.ts';
import type { StyleId } from '../style/registry.ts';

export interface QualityState {
  /** LGT2: the viewport mode. */
  mode: ViewportMode;
  /** LGT2: the export quality Final shows. */
  finalQuality: RenderQuality;
  /** ANIME2 (SPEC §46.2): the viewport style chosen in the toolbar (app/viewStyle.ts; Solid draws Standard). */
  style: StyleId;
  /** PERF9: the number of engaged rungs (the HUD's Q level). */
  adaptive: AdaptiveLevel;
  /** PERF9: the engaged rung ids in engagement order (rungs.ts; the cost controller moves them). */
  rungs: readonly string[];
  /** PERF1: benchmarks and the parity test pin the adaptive level (the controller stops moving it). */
  pinned: boolean;
  /** PERF1: what the user is doing (PERF5 drives it). */
  tier: EditorTier;
  /** PERF1: editor performance settings (PERF9 adds the UI). */
  settings: Readonly<EditorPerfSettings>;
  /** PERF3: the GPU class from the renderer string (picks the automatic editor DPR cap). */
  gpu: GpuClass;
  /** PERF9: the device runs on battery (the 'auto' battery saver). */
  onBattery: boolean;
  /** B15/PERF1: the running offline render's profile (null in the editor). */
  session: RenderProfile | null;
  /**
   * The game fork (docs/GAME_PLAN.md §12.4): fields the game sets over the editor's profile (its real-time profile:
   * fewer shadow maps, no helpers). Null in the studio; never applied to a render session.
   */
  overrides: Partial<QualityProfile> | null;
  /**
   * PERF1 test hook (`npm run parity -- --leak`): one editor field that deliberately leaks into the render profile,
   * to prove the parity test catches a leak. Always null outside that self-test.
   */
  leak: ProfileKey | null;
  /**
   * PERF13 test hook (`npm run perf:gate -- --self-test`): editor fields that deliberately take High's render values (a
   * lost editor saving), to prove the perf gate catches a regression. Always null outside that self-test.
   */
  regress: readonly ProfileKey[] | null;
}

export const qualityStore = createStore<QualityState>()(() => ({
  mode: DEFAULT_VIEWPORT_MODE, finalQuality: DEFAULT_FINAL_QUALITY, style: 'standard', adaptive: 0, rungs: [], pinned: false, tier: 'idle',
  settings: DEFAULT_EDITOR_SETTINGS, gpu: 'unknown', onBattery: false, session: null, overrides: null, leak: null, regress: null,
}));

/** The inputs resolveProfile() reads (tests pass partial states; missing fields take the defaults). */
export type QualityInput = Pick<QualityState, 'mode' | 'finalQuality' | 'adaptive'> & Partial<QualityState>;

/**
 * Pure: the profile for a state: the render session's when one runs, else the editor's (PERF9: the engaged rungs, or
 * the first `adaptive` rungs when a state names no rungs).
 */
export function profileFor(state: QualityInput): QualityProfile {
  const editor = (): QualityProfile => {
    const profile = regressed(
      editorProfile(state, state.tier ?? 'idle', state.rungs ?? state.adaptive, state.settings ?? DEFAULT_EDITOR_SETTINGS,
        state.gpu ?? 'unknown', state.onBattery ?? false),
      state.regress ?? null,
    );
    return state.overrides ? { ...profile, ...state.overrides } : profile;
  };
  const session = state.session ?? null;
  if (!session) return editor();
  const leak = state.leak ?? null;
  return leak ? { ...session, [leak]: editor()[leak] } : session;
}

/** PERF13 self-test: the editor profile with `fields` at High's render values. */
function regressed(profile: QualityProfile, fields: readonly ProfileKey[] | null): QualityProfile {
  if (!fields || fields.length === 0) return profile;
  const exact = renderProfile(QUALITY_PRESETS.high);
  return fields.reduce<QualityProfile>((out, field) => ({ ...out, [field]: exact[field] }), profile);
}

let memoState: QualityState | null = null;
let memoProfile: QualityProfile | null = null;

/**
 * The profile in effect now (memoized per store state, so hooks get a stable object; a state change that resolves to
 * the same values, such as a tier flip with no tier reduction, keeps the previous object and re-renders nothing).
 */
export function resolveProfile(state: QualityState = qualityStore.getState()): QualityProfile {
  if (state !== memoState || !memoProfile) {
    memoState = state;
    const next = profileFor(state);
    if (!memoProfile || isRenderProfile(next) !== isRenderProfile(memoProfile) || profileDiff(next, memoProfile).length > 0) memoProfile = next;
  }
  return memoProfile;
}

/** The running render's profile, or null in the editor. */
export function activeRenderProfile(): RenderProfile | null {
  return qualityStore.getState().session;
}

export function isRenderSession(): boolean {
  return qualityStore.getState().session !== null;
}

/**
 * The render session starts: its preset's profile replaces the editor's until endRenderSession(). ANIME2: in the job's
 * style (default Standard), whatever the viewport shows.
 */
export function beginRenderSession(preset: QualityPreset, style: StyleId = 'standard'): RenderProfile {
  const session = renderProfile(preset, style);
  qualityStore.setState({ session });
  return session;
}

export function endRenderSession(): void {
  qualityStore.setState({ session: null });
}

/** Editor actions (toolbar, adaptive monitor, benchmarks, dev hooks). */
export const qualityActions = {
  setMode(mode: ViewportMode): void {
    qualityStore.setState({ mode });
  },
  setFinalQuality(finalQuality: RenderQuality): void {
    qualityStore.setState({ finalQuality });
  },
  /** ANIME2: the viewport style (editor state only; app/viewStyle.ts runs it behind the loading screen). */
  setStyle(style: StyleId): void {
    if (qualityStore.getState().style !== style) qualityStore.setState({ style });
  },
  /** B4's HQ toggle (kept for tools/shots.ts): on = Final at High quality, off = Preview. */
  setHq(hq: boolean): void {
    qualityStore.setState(hq ? { mode: 'final', finalQuality: 'high' } : { mode: 'preview' });
  },
  /** Steps down the ladder: engages the next `steps` rungs in registry order (benchmarks, dev hooks). */
  degrade(steps = 1): void {
    qualityStore.setState((s) => {
      const add = qualityRungs().map((r) => r.id).filter((id) => !s.rungs.includes(id)).slice(0, Math.max(0, Math.round(steps)));
      const rungs = [...s.rungs, ...add];
      return { rungs, adaptive: rungs.length };
    });
  },
  /** Releases the last engaged rung. */
  improve(): void {
    qualityStore.setState((s) => {
      const rungs = s.rungs.slice(0, -1);
      return { rungs, adaptive: rungs.length };
    });
  },
  /** B18: back to full quality (benchmarks start from level 0). */
  resetAdaptive(): void {
    qualityStore.setState({ adaptive: 0, rungs: [] });
  },
  /** PERF9: the cost controller's step (engaged ids in engagement order). */
  setRungs(rungs: readonly string[]): void {
    qualityStore.setState({ rungs, adaptive: rungs.length });
  },
  /** PERF1/PERF9: pins the first `level` rungs (benchmarks, parity); null unpins (the controller moves them again). */
  pin(level: AdaptiveLevel | null): void {
    if (level === null) {
      qualityStore.setState({ pinned: false });
      return;
    }
    const n = stepAdaptive(0, level);
    qualityStore.setState({ pinned: true, adaptive: n, rungs: ladderRungs(n) });
  },
  /** PERF9: the device's power source changed (the 'auto' battery saver). */
  setOnBattery(onBattery: boolean): void {
    if (qualityStore.getState().onBattery !== onBattery) qualityStore.setState({ onBattery });
  },
  setTier(tier: EditorTier): void {
    if (qualityStore.getState().tier !== tier) qualityStore.setState({ tier });
  },
  setSettings(settings: Partial<EditorPerfSettings>): void {
    qualityStore.setState((s) => ({ settings: { ...s.settings, ...settings } }));
  },
  /** The game fork: fields over the editor's profile (null: none). */
  setOverrides(overrides: Partial<QualityProfile> | null): void {
    qualityStore.setState({ overrides });
  },
  /** PERF3: the viewport reports its GPU class once the renderer exists. */
  setGpu(gpu: GpuClass): void {
    if (qualityStore.getState().gpu !== gpu) qualityStore.setState({ gpu });
  },
  /** PERF1 parity self-test only: leak one editor field into renders (null = none). */
  injectLeak(leak: ProfileKey | null): void {
    qualityStore.setState({ leak });
  },
  /** PERF13 perf-gate self-test only: editor fields that take render values (null = none). */
  injectRegression(regress: readonly ProfileKey[] | null): void {
    qualityStore.setState({ regress });
  },
};
