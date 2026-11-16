// Scene loading (SPEC §20.2). Heavy changes (a room, a template, a lighting preset, new characters, a different light
// setup) used to freeze the editor: three.js compiled every changed shader synchronously inside the next frame, and
// models and textures popped in one by one. Now the viewport shows a loading screen and stops drawing while it:
//   1. waits until every model, texture and environment has loaded (the B15 load tracker), with a count;
//   2. compiles every material for the new light setup with `compileAsync` (parallel, the page stays responsive);
//   3. uploads textures a few per frame (time-sliced, no long frame);
//   4. draws a few warm-up frames behind the screen (shadow and post-effect shaders);
// then fades the screen out, so the first frame you see is complete and moving is smooth. A change during loading
// restarts from step 1 behind the same screen. Skipped while an offline render owns the viewport.
// HOUSE3 (SPEC §47.4): prepare hooks run once React committed the change (the camera stands where it will be), before
// the assets step: the house stream picks the rooms in view there, so the screen waits only for their furniture.
import type { RootState } from '@react-three/fiber';
import type { Material, Object3D, Texture } from 'three';
import { create } from 'zustand';
import { registerReadiness } from '../../export/readiness.ts';
import { loadTracker } from '../../assets/loadTracker.ts';
import { isRenderSession } from '../../quality/index.ts';

export type LoadingStage = 'prepare' | 'assets' | 'shaders' | 'textures' | 'warmup';

export const LOADING_STAGES: ReadonlyArray<{ id: Exclude<LoadingStage, 'prepare'>; label: string }> = [
  { id: 'assets', label: 'Models and textures' },
  { id: 'shaders', label: 'Materials and lights' },
  { id: 'textures', label: 'Uploading textures' },
  { id: 'warmup', label: 'First frames' },
];

export interface LoadingState {
  visible: boolean;
  /** Fading out (the scene is ready). */
  fading: boolean;
  title: string;
  stage: LoadingStage;
  /** 0–1. */
  progress: number;
  /** e.g. "12 of 30 files". */
  detail: string;
}

export const useSceneLoading = create<LoadingState>()(() => ({
  visible: false, fading: false, title: '', stage: 'prepare', progress: 0, detail: '',
}));

/** Fade-out length (keep in sync with loading.css). */
export const FADE_MS = 400;
/** The screen stays at least this long, so a quick change does not flash. */
const MIN_VISIBLE_MS = 450;
/** Give up waiting for loads after this long (a broken file must not block the editor). */
const ASSET_TIMEOUT_MS = 60_000;
/** Frames in a row with nothing loading before the assets count as done (loads chain: GLB → textures). */
const QUIET_FRAMES = 6;
/** Time budget per frame for texture uploads. */
const UPLOAD_SLICE_MS = 8;
const WARMUP_FRAMES = 4;
/** Passes before giving up on loads that keep starting during warm-up. */
const MAX_PASSES = 4;

let host: (() => RootState) | null = null;
let generation = 0;
let holds = 0;
let running: Promise<void> | null = null;
let shownAt = 0;
const waits = new Set<Promise<unknown>>();
const prepareHooks = new Set<(state: RootState) => void>();

/** HOUSE3: runs at every preparation pass after React committed, before the assets step; returns the removal. */
export function addPrepareHook(hook: (state: RootState) => void): () => void {
  prepareHooks.add(hook);
  return () => {
    prepareHooks.delete(hook);
  };
}

const nextFrame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const set = (patch: Partial<LoadingState>): void => useSceneLoading.setState(patch);
/** Progress never goes backwards within a session (a second pass keeps the bar where it was). */
const advance = (progress: number, patch: Partial<LoadingState> = {}): void =>
  set({ ...patch, progress: Math.max(useSceneLoading.getState().progress, progress) });

/** The viewport registers itself (LoadingHost); returns the unregister function. */
export function registerLoadingHost(get: () => RootState): () => void {
  host = get;
  return () => {
    if (host === get) host = null;
  };
}

function busy(): boolean {
  return loadTracker.inFlight > 0 || holds > 0 || waits.size > 0;
}

// PERF10 (SPEC §45.10): a render also waits for actions that hold the loading screen and for its waits.
registerReadiness({
  id: 'scene-loading',
  state: () => (holds > 0 || waits.size > 0 ? { wait: 'the scene is still loading' } : null),
});

async function waitAssets(pass: number): Promise<void> {
  set({ stage: 'assets' });
  const started = loadTracker.started;
  const already = loadTracker.inFlight;
  const deadline = performance.now() + ASSET_TIMEOUT_MS;
  let quiet = 0;
  while (performance.now() < deadline && pass === generation) {
    const total = loadTracker.started - started + already;
    const done = total - loadTracker.inFlight;
    advance(0.05 + 0.5 * (total > 0 ? done / total : 1), { detail: total > 0 ? `${done} of ${total} files` : '' });
    quiet = busy() ? 0 : quiet + 1;
    if (quiet >= QUIET_FRAMES) return;
    await nextFrame();
  }
}

type CompileWrap = (compile: () => Promise<void>) => Promise<void>;
let compileWrap: CompileWrap | null = null;

/**
 * ANIME2 (SPEC §46.2): the style swap wraps the compile step so a styled scene compiles the materials it will draw
 * (its variants); returns the removal. Without a wrap (Standard) the step is as before.
 */
export function setCompileWrap(wrap: CompileWrap): () => void {
  compileWrap = wrap;
  return () => {
    if (compileWrap === wrap) compileWrap = null;
  };
}

async function compileShaders(get: () => RootState): Promise<void> {
  set({ stage: 'shaders', detail: '' });
  const { gl, scene, camera } = get();
  const compile = async (): Promise<void> => {
    await gl.compileAsync(scene, camera);
  };
  // compileAsync reports no progress: the bar eases toward 85 % while the GPU compiles in parallel.
  let compiling = true;
  void (async () => {
    while (compiling) {
      const { progress } = useSceneLoading.getState();
      advance(progress + (0.85 - progress) * 0.04);
      await nextFrame();
    }
  })();
  try {
    await (compileWrap ? compileWrap(compile) : compile());
  } catch (error) {
    console.warn('Loading: compileAsync failed', error);
  } finally {
    compiling = false;
  }
}

function sceneTextures(scene: Object3D): Texture[] {
  const seen = new Set<Texture>();
  scene.traverse((object) => {
    const material = (object as Object3D & { material?: Material | Material[] }).material;
    for (const m of Array.isArray(material) ? material : material ? [material] : []) {
      for (const value of Object.values(m)) {
        const texture = value as Texture | null;
        if (texture && (texture as { isTexture?: boolean }).isTexture) seen.add(texture);
      }
    }
  });
  return [...seen];
}

async function uploadTextures(get: () => RootState, pass: number): Promise<void> {
  advance(0.85, { stage: 'textures' });
  const { gl, scene } = get();
  const textures = sceneTextures(scene);
  let i = 0;
  while (i < textures.length && pass === generation) {
    const sliceEnd = performance.now() + UPLOAD_SLICE_MS;
    while (i < textures.length && performance.now() < sliceEnd) {
      const texture = textures[i++];
      if (texture) gl.initTexture(texture);
    }
    advance(0.85 + 0.1 * (i / textures.length), { detail: `${i} of ${textures.length} textures` });
    await nextFrame();
  }
}

async function warmUp(get: () => RootState, frameloop: RootState['frameloop']): Promise<void> {
  advance(0.96, { stage: 'warmup', detail: '' });
  get().setFrameloop(frameloop);
  // PERF5: the demand loop draws the warm-up frames because something asks for each one.
  for (let i = 0; i < WARMUP_FRAMES; i++) {
    get().invalidate();
    await nextFrame();
  }
  advance(1);
}

/** One preparation: passes until no change arrived during the last one (bounded). */
async function prepare(get: () => RootState, frameloop: RootState['frameloop']): Promise<void> {
  let pass = -1;
  for (let attempt = 0; attempt < MAX_PASSES && pass !== generation; attempt++) {
    pass = generation;
    get().setFrameloop('never');
    // Let React commit the change behind the screen, and the screen paint.
    await nextFrame();
    await nextFrame();
    for (const hook of prepareHooks) {
      try {
        hook(get());
      } catch (error) {
        console.warn('Loading: prepare hook failed', error);
      }
    }
    await waitAssets(pass);
    if (pass !== generation) continue;
    await compileShaders(get);
    if (pass !== generation) continue;
    await uploadTextures(get, pass);
    if (pass !== generation) continue;
    await warmUp(get, frameloop);
    // Something started loading during warm-up (lazy textures): one more pass behind the screen.
    if (busy() && pass === generation) generation++;
  }
  get().setFrameloop(frameloop);
  get().invalidate();
  // Actions still working or loads still running: wait (bounded) with the scene drawing behind the screen (the
  // viewport holds frames while the screen is up, PERF5).
  const deadline = performance.now() + ASSET_TIMEOUT_MS;
  while (busy() && performance.now() < deadline) await nextFrame();
}

async function run(): Promise<void> {
  const get = host;
  if (!get) return;
  const initial = get().frameloop;
  // PERF5: the editor's loop is 'demand' (the Canvas prop); 'never' here means another host still holds it.
  const frameloop = initial === 'never' ? 'demand' : initial;
  try {
    for (let round = 0; ; round++) {
      const start = generation;
      await prepare(get, frameloop);
      const shown = performance.now() - shownAt;
      if (shown < MIN_VISIBLE_MS) await sleep(MIN_VISIBLE_MS - shown);
      const settled = generation === start;
      if (!settled && round < MAX_PASSES) continue;
      // B18: the scene is complete from here (tools/bench.ts reads this mark for the first-template load time).
      performance.mark('ss:scene-ready');
      set({ fading: true });
      await sleep(FADE_MS);
      // A new change during the fade: back behind the screen and prepare again.
      if (generation !== start && round < MAX_PASSES && !useSceneLoading.getState().fading) continue;
      set({ visible: false, fading: false, progress: 0, detail: '' });
      return;
    }
  } finally {
    if (host && host().frameloop === 'never' && !isRenderSession()) host().setFrameloop(frameloop);
    host?.().invalidate();
  }
}

export const sceneLoading = {
  /**
   * Shows the loading screen (or keeps it, with the new title) and prepares the scene behind it. `waitFor` is waited
   * on as part of the assets step. `auto` (a detected change) keeps the title of an action that holds the screen.
   * Resolves when the screen starts fading out.
   */
  begin(title: string, options: { waitFor?: Promise<unknown>; auto?: boolean } = {}): Promise<void> {
    const { waitFor, auto = false } = options;
    generation++;
    if (waitFor) {
      waits.add(waitFor);
      const done = (): void => {
        waits.delete(waitFor);
      };
      waitFor.then(done, done);
    }
    if (!host || isRenderSession()) return Promise.resolve();
    const { visible, fading } = useSceneLoading.getState();
    if (!visible || fading) shownAt = performance.now();
    const keepTitle = auto && holds > 0 && visible && !fading;
    const shownTitle = keepTitle ? useSceneLoading.getState().title : title;
    set(running ? { visible: true, fading: false, title: shownTitle } : { visible: true, fading: false, title: shownTitle, stage: 'prepare', progress: 0.02, detail: '' });
    if (!running) {
      running = run().finally(() => {
        running = null;
      });
    }
    return running;
  },
  /** Keeps the loading screen up until the returned release is called (an action that is still working). */
  hold(): () => void {
    holds++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      holds = Math.max(0, holds - 1);
    };
  },
};

/**
 * Shows the loading screen and lets it paint before running a heavy action, so the editor never freezes on a
 * half-drawn scene: the action's document change, loads and shader work all happen behind the screen.
 */
export async function withSceneLoading(title: string, action: () => void | Promise<void>): Promise<void> {
  const release = sceneLoading.hold();
  void sceneLoading.begin(title);
  try {
    await nextFrame();
    await nextFrame();
    await action();
  } finally {
    release();
  }
}

/** B16: the viewport's R3F state (imports land in front of its camera), or null before the viewport mounts. */
export function viewportState(): RootState | null {
  return host?.() ?? null;
}
