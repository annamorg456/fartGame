// Offline renderer core (SPEC §4.6, §13.1, §27; B15): deterministic renders of the scene for image export and video
// (R1). Rendering never reads the wall clock: every sample names its output time τ and scene time t = R(τ).
//
// The scene is the live viewport's (one view component per entity, SPEC §3.1), so the renderer drives it through a
// host the viewport registers (src/viewport/offline/OfflineRenderHost.tsx): the editor loop is paused, the canvas
// renders at the export size behind the modal (§13.2), helpers are hidden and the quality preset applies. Each step
// runs every frame callback (time remap, camera track and transitions, layers, particles, attachments) at the sample
// with an explicit frame delta. Before the first sample the renderer pre-rolls the recorded histories (follow
// smoothing, particle paths) and settles crossfades, then waits until every asset is loaded and every material is
// compiled. Jittered sub-samples are averaged (High AA; R1 adds motion blur). Same input → same bytes.
// PERF10 (SPEC §45.10): readiness is a hard gate (readiness.ts): a timeout or a failed load stops the render with a
// message, and a frame during which a load started is drawn again once it has arrived.
// §49.1: yields are MessageChannel tasks and readiness waits skip requestAnimationFrame in a hidden tab (it never
// fires there), so a long render left in a background tab keeps going; the frames are unchanged.
import type { StyleId } from '../style/registry.ts';
import { outputAt, timeMapOf } from '../cameras/timeRemap.ts';
import { docs } from '../document/store.ts';
import type { Id } from '../document/types.ts';
import { loadTracker } from '../assets/loadTracker.ts';
import { Accumulator } from './accumulator.ts';
import { nextTask } from './background.ts';
import { beforeRender } from './renderWaits.ts';
import { currentReadiness, READY_TIMEOUT_MS, RenderNotReadyError } from './readiness.ts';
import { type FrameSample, frameSamples, prerollTimes, sceneTimeAt } from './frameTimes.ts';
import { renderSize, type Size, supersampleFor } from './image.ts';
import type { PathTraceContext } from './pathtrace/context.ts';
import { type QualityPreset, type RenderQuality, samplesPerFrame, stillQuality } from './quality.ts';

/** Which camera renders: the camera track (cuts and transitions), one camera, or the editor view (no camera). */
export type RenderCamera = { type: 'track' } | { type: 'camera'; id: Id } | { type: 'editor' };

export interface RenderSetup {
  /** Render (drawing buffer) size: the output size times the supersampling factor. */
  width: number;
  height: number;
  quality: QualityPreset;
  transparent: boolean;
  camera: RenderCamera;
  /** R1 video: frames are stepped in order; a fast camera turn gets a directional blur (Draft/Standard). */
  motion?: { shutter: number } | null;
  /** ANIME2 (SPEC §46.2): the job's render style (absent = Standard), whatever the viewport shows. */
  style?: StyleId;
}

export interface RenderHostLimits {
  /** Largest render side the GPU allows (texture, renderbuffer and viewport limits). */
  maxSide: number;
  /** The viewport's drawing buffer size (the "Viewport size" preset). */
  viewport: Size;
}

/** The live viewport, driven frame by frame. */
export interface SceneRenderHost {
  limits(): RenderHostLimits;
  /** Pauses the editor loop, sizes the canvas, hides helpers, applies the quality. Resolves once React committed. */
  begin(setup: RenderSetup): Promise<void>;
  /**
   * Runs every frame callback at the sample with frame delta `dt` (seconds). With `draw` the frame is rendered and the
   * canvas holding it is returned (read it before the next step); without, nothing is drawn (pre-roll) and null is returned.
   */
  step(sample: FrameSample, dt: number, draw: boolean): HTMLCanvasElement | null;
  /** Compiles every material and uploads every texture for the current camera (`compileAsync`, `initTexture`). */
  prepare(): Promise<void>;
  /** Restores the editor (size, loop, helpers, camera, playhead). */
  end(): Promise<void>;
  /** LGT3: the live scene and the frame's look for the path tracer (after a step); absent = cannot path trace. */
  pathTraceContext?(): PathTraceContext;
}

let host: SceneRenderHost | null = null;
let busy = false;

/** Installs the viewport's render host; returns the uninstall function. */
export function registerRenderHost(next: SceneRenderHost): () => void {
  host = next;
  return () => {
    if (host === next) host = null;
  };
}

export const renderHostLimits = (): RenderHostLimits | null => host?.limits() ?? null;
export const isRendering = (): boolean => busy;

/** Pre-roll length before the first sample: the longest follow smoothing plus a margin, at least 2 s. */
export const PREROLL_S = 2;
export const PREROLL_HZ = 30;
/** Settle steps at the sample time (frame delta 0.1 s each): finishes crossfades and look-at smoothing. */
const SETTLE_STEPS = 10;
const SETTLE_DT = 0.1;

export interface StillOptions {
  /** Output time τ (the playhead's ruler time). */
  outTime: number;
  /** Output size in pixels. */
  size: Size;
  quality?: RenderQuality;
  /** ANIME1: an explicit preset instead of the still's (golden frames render a video speed's frame). */
  preset?: QualityPreset;
  transparent: boolean;
  camera: RenderCamera;
  /** ANIME2: the still's render style (absent = Standard; the dialog passes the project style or its choice). */
  style?: StyleId;
  onProgress?: (stage: string, fraction: number) => void;
}

export interface StillResult {
  blob: Blob;
  size: Size;
  supersample: number;
  samples: number;
}

/** R1: takes the render host for one render (images and videos never overlap); `releaseHost` gives it back. */
export function claimHost(): SceneRenderHost {
  const target = host;
  if (!target) throw new Error('The viewport is not ready to render.');
  if (busy) throw new Error('A render is already running.');
  busy = true;
  return target;
}

export function releaseHost(): void {
  busy = false;
}

/**
 * R1: everything before the first drawn sample at (τ, t): pre-roll, settle, wait for the assets, compile the
 * materials, settle again. The host must have begun.
 */
export async function prepareAt(target: SceneRenderHost, tau: number, t: number, onStage?: (stage: string) => void): Promise<void> {
  await readyWarmUp(target, tau, t, (reasons) => onStage?.(`Waiting: ${reasons.join(', ')}`));
  onStage?.('Loading assets');
  await waitUntilReady(target, { outTime: tau, sceneTime: t, jitter: [0, 0] }, (reasons) => onStage?.(`Waiting: ${reasons.join(', ')}`));
  await target.prepare();
  settle(target, { outTime: tau, sceneTime: t, jitter: [0, 0] });
}

/** Renders one PNG at output time τ (SPEC §13.1). One render at a time. */
export async function renderStill(options: StillOptions): Promise<StillResult> {
  const progress = options.onProgress ?? (() => undefined);
  // BLQ1: the blanket cloth finishes baking first.
  await beforeRender(progress);
  const target = claimHost();
  try {
    const preset = options.preset ?? stillQuality(options.quality ?? 'high');
    const { maxSide } = target.limits();
    const supersample = supersampleFor(options.size, preset.supersample, maxSide);
    const render = renderSize(options.size, supersample);
    const { doc } = docs.store.getState();
    const tl = doc.timeline;
    const map = timeMapOf(tl);
    const tau = Math.max(0, options.outTime);
    const t = sceneTimeAt(map, tau, tl.duration);
    const samples = frameSamples(map, tl.duration, tau, tl.fps, samplesPerFrame(preset, options.size.width, options.size.height), 0);

    progress('Preparing', 0);
    await target.begin({
      width: render.width, height: render.height, quality: preset, transparent: options.transparent, camera: options.camera,
      ...(options.style ? { style: options.style } : {}),
    });
    try {
      await readyWarmUp(target, tau, t, (reasons) => progress(`Waiting: ${reasons.join(', ')}`, 0.1));
      progress('Loading assets', 0.2);
      await waitUntilReady(target, { outTime: tau, sceneTime: t, jitter: [0, 0] }, (reasons) => progress(`Waiting: ${reasons.join(', ')}`, 0.2));
      await target.prepare();
      settle(target, { outTime: tau, sceneTime: t, jitter: [0, 0] });
      const output = document.createElement('canvas');
      output.width = options.size.width;
      output.height = options.size.height;
      const ctx = output.getContext('2d', { willReadFrequently: samples.length > 1 });
      if (!ctx) throw new Error('2D canvas unavailable');
      const accumulator = samples.length > 1 ? new Accumulator(output.width, output.height) : null;
      const first: FrameSample = samples[0] ?? { outTime: tau, sceneTime: t, jitter: [0, 0] };
      await drawReady(target, first, async () => {
        accumulator?.reset();
        for (let i = 0; i < samples.length; i++) {
          progress('Rendering', 0.3 + (0.6 * i) / samples.length);
          const sample = samples[i];
          if (!sample) continue;
          const scaled: FrameSample = { ...sample, jitter: [sample.jitter[0] * supersample, sample.jitter[1] * supersample] };
          const source = target.step(scaled, 0, true);
          if (!source) throw new Error('The viewport did not render a frame.');
          drawDownsampled(ctx, source, output.width, output.height);
          if (accumulator) accumulator.add(ctx.getImageData(0, 0, output.width, output.height).data);
          // Yield between samples so the modal's progress paints.
          await nextTask();
        }
      }, (reasons) => progress(`Waiting: ${reasons.join(', ')}`, 0.3));
      if (accumulator) {
        const image = ctx.createImageData(output.width, output.height);
        accumulator.result(image.data);
        ctx.putImageData(image, 0, 0);
      }
      progress('Encoding', 0.95);
      const blob = await toPng(output);
      progress('Done', 1);
      return { blob, size: { ...options.size }, supersample, samples: samples.length };
    } finally {
      await target.end();
    }
  } finally {
    releaseHost();
  }
}

/** Pre-roll seconds for the current scene: covers the longest follow smoothing (SPEC §25.3). */
function prerollSeconds(): number {
  let longest = 0;
  for (const entity of Object.values(docs.store.getState().doc.entities)) {
    if (entity.kind === 'camera' && entity.follow) longest = Math.max(longest, entity.follow.smoothing);
  }
  return Math.max(PREROLL_S, longest + 0.5);
}

/**
 * ANIME1: a scene still loading when the render starts (a character or a garment arriving late) is waited for before
 * the pre-roll, so what the pre-roll integrates (springs, cloth, smoothing) never depends on when an asset arrived. A
 * ready scene goes straight to the pre-roll, as before.
 */
async function readyWarmUp(target: SceneRenderHost, tau: number, t: number, onWaiting?: (reasons: string[]) => void): Promise<void> {
  if (!currentReadiness().ready) await waitUntilReady(target, { outTime: tau, sceneTime: t, jitter: [0, 0] }, onWaiting);
  await warmUp(target, t, tau, prerollSeconds());
}

/** Steps the scene through the pre-roll window up to t without drawing, then settles at t. */
async function warmUp(target: SceneRenderHost, t: number, tau: number, seconds: number): Promise<void> {
  const map = timeMapOf(docs.store.getState().doc.timeline);
  const times = prerollTimes(t, seconds, PREROLL_HZ);
  for (let i = 0; i < times.length; i++) {
    const time = times[i] ?? t;
    target.step({ outTime: outputAt(map, time, 'first'), sceneTime: time, jitter: [0, 0] }, 1 / PREROLL_HZ, false);
    if (i % 15 === 14) await nextTask();
  }
  target.step({ outTime: tau, sceneTime: t, jitter: [0, 0] }, 1 / PREROLL_HZ, false);
  settle(target, { outTime: tau, sceneTime: t, jitter: [0, 0] });
}

function settle(target: SceneRenderHost, sample: FrameSample): void {
  for (let i = 0; i < SETTLE_STEPS; i++) target.step(sample, SETTLE_DT, false);
  target.step(sample, 0, false);
}

/**
 * PERF10: waits until no asset is loading, no load started during the last step (loads can chain) and every readiness
 * check passes. A failed check stops the render at once, the timeout after READY_TIMEOUT_MS (RenderNotReadyError);
 * a render never goes on at lower detail.
 */
export async function waitUntilReady(target: SceneRenderHost, sample: FrameSample, onWaiting?: (reasons: string[]) => void): Promise<void> {
  const deadline = performance.now() + READY_TIMEOUT_MS;
  let quiet = 0;
  let state = currentReadiness();
  while (quiet < 2) {
    const left = deadline - performance.now();
    if (left <= 0) throw new RenderNotReadyError(state.waiting.length ? state.waiting : ['assets kept loading'], READY_TIMEOUT_MS);
    const before = loadTracker.started;
    await Promise.race([loadTracker.idle(), sleep(Math.min(left, 250))]);
    // Let React commit what the loads changed, then run the frame callbacks that apply them (§49.1: rAF never fires
    // in a hidden tab; React commits there on tasks).
    await (document.visibilityState === 'hidden' ? nextTask() : nextFrame());
    target.step(sample, 0, false);
    await nextTask();
    state = currentReadiness();
    if (state.failed.length) throw new RenderNotReadyError(state.failed, null);
    quiet = state.ready && loadTracker.started === before ? quiet + 1 : 0;
    if (!state.ready) onWaiting?.(state.waiting);
  }
}

/**
 * PERF10: draws one output frame (`draw` steps and reads all its samples) once everything is ready; when a load
 * started or a check stopped passing while it drew, waits and draws it again (`redo`: frame deltas 0, the scene is
 * already at the frame). Gives up after two redraws.
 */
export async function drawReady<T>(target: SceneRenderHost, sample: FrameSample, draw: (redo: boolean) => Promise<T>,
  onWaiting?: (reasons: string[]) => void): Promise<T> {
  if (!currentReadiness().ready) await waitUntilReady(target, sample, onWaiting);
  for (let attempt = 0; ; attempt++) {
    const before = loadTracker.started;
    const out = await draw(attempt > 0);
    const state = currentReadiness();
    if (state.failed.length) throw new RenderNotReadyError(state.failed, null);
    if (state.ready && loadTracker.started === before) return out;
    if (attempt >= 2) throw new RenderNotReadyError(state.waiting.length ? state.waiting : ['assets kept loading while drawing'], null);
    await waitUntilReady(target, sample, onWaiting);
  }
}

export function drawDownsampled(ctx: CanvasRenderingContext2D, source: HTMLCanvasElement, width: number, height: number): void {
  ctx.clearRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, source.width, source.height, 0, 0, width, height);
}

function toPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not encode the PNG'))), 'image/png');
  });
}

/** §49.1: a MessageChannel task (background.ts), not a chained setTimeout (throttled in a background tab). */
export { nextTask };
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
export const nextFrame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));
