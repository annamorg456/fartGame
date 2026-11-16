// Background cloth baking (SPEC §44.1, BLQ1): after the document changes (and once at load), every blanket on a bed
// gets its inputs recorded by stepping the live scene through the timeline at 30 Hz with the contact scan's host
// (posed exactly as for playback and rendering, nothing drawn), in ~10 ms slices with normal frames in between, so the
// editor stays responsive; then clothBakes.ts reconciles each recording (keep, adopt from IndexedDB, or re-bake from
// the first changed frame in the worker). Sampling waits while playing, rendering, scanning contacts, loading or
// dragging, and restarts when the document changes under it. Renders wait for the bakes (renderWaits.ts). No React.
// PERF6 (SPEC §45.6): slices run between frames through the background scheduler (app/scheduler/background.ts) within
// its budget (replays included), as measure steps (frames/measureSteps.ts: the picture-only callbacks skip their
// work), and resume without the 12-frame replay when the last recorded frame re-poses exactly (resumeCheck.ts).
// Sampling starts only after 300 ms without input.
// §49.2 (follow-up #45): each blanket records its bake window (bakeWindow.ts: from its `bakeFrom`, settled there, two
// minutes at most); blankets with the same window share a sweep. Renders wait with a stall timeout (renderWait.ts).
import { useAssets } from '../../app/assets.ts';
import { useContacts } from '../../app/contactActions.ts';
import { playback } from '../../app/playback.ts';
import { sceneAtPlayhead } from '../../app/timelineActions.ts';
import { loadTracker } from '../../assets/loadTracker.ts';
import { nextSlice, sinceInput } from '../../app/scheduler/background.ts';
import { backfillLateBodies, bakeStatic, CLOTH_FPS, emptyInputs, frameCount } from '../../blanket/cloth/inputs.ts';
import { bakeStart, bakeTimeOf } from '../../blanket/cloth/bakeWindow.ts';
import { fabricOf } from '../../blanket/fabrics.ts';
import { blanketSupport, bedSupport } from '../../blanket/model.ts';
import { docs } from '../../document/store.ts';
import type { SceneDoc } from '../../document/types.ts';
import { isRendering } from '../../export/offlineRenderer.ts';
import { registerRenderWait } from '../../export/renderWaits.ts';
import { RenderNotReadyError } from '../../export/readiness.ts';
import { type ScanHost, scanHost } from '../contacts/scanHost.ts';
import { beginMeasureSteps, endMeasureSteps } from '../frames/measureSteps.ts';
import { useSceneLoading } from '../loading/sceneLoading.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';
import { bakeProgress, bakesBusy, editCount, keepOnly, markEdited, reconcile, setSamplingProgress } from './clothBakes.ts';
import { clothRelevant } from './clothRelevant.ts';
import { StallTimer, STALL_MS } from './renderWait.ts';
import { bakeSlots, diffRecorded } from './clothDev.ts';
import type { ClothTarget, SlotMap } from './clothInputs.ts';
import { recordFrame } from './clothInputs.ts';
import { charactersSettled, forgetPose, rememberPose, samePose } from './resumeCheck.ts';

/** Quiet time after the last change before re-sampling (ms). */
const DEBOUNCE_MS = 500;
/** PERF6: quiet time after the last pointer, wheel or key input before a recording starts (ms). */
const QUIET_MS = 300;
/**
 * Clip swaps crossfade over wall-clock time (layeredMixer LAYER_FADE, 0.25 s) and the normal frames between slices
 * pose the scene at the playhead, so each slice first replays the 12 frames (0.4 s) before it; from frame 0 it settles
 * like the offline renderer (10 steps of 0.1 s). The recording is then the sequential, render-equivalent one whatever
 * the playhead does in between.
 */
const RESUME_ROLL = 12;
const SETTLE_STEPS = 10;
const SETTLE_DT = 0.1;
/** Characters that never finish loading stop holding the bake back after this long (ms). */
const LOAD_GRACE_MS = 15_000;

/** True while the sampler steps the scene (the blanket views skip their own work). */
export const clothSampling = { active: false };
/**
 * Dev/QA: `sliceMs` fixes the work per sampling slice (ms; 0 = the background scheduler's budget); review tools in
 * software WebGL raise it (fewer, slow frames between). PERF6: `resumeCheck` off always replays (the old way);
 * `verifyResume` replays after a passed check too and warns when the poses disagree (review).
 */
export const clothTuning = { sliceMs: 0, resumeCheck: true, verifyResume: false };

/** PERF6: the last sweep's slices (dev HUD, review logs). */
export const clothSamplerStats = { slices: 0, resumed: 0, replayed: 0, longestSliceMs: 0, mismatches: 0 };

let generation = 0;
const runtimeIds = new WeakMap<object, number>();
let runtimeCounter = 0;
let runtimeKey = '';
let wanted = true;
let running = false;
let lastChange = 0;
/** §49.2: frames stepped by the sweeps (recorded or warm-up): the render wait's progress mark with bakeProgress(). */
let sweptFrames = 0;

const nextFrame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Blankets that bake: visible, on a bed or (BLQ2) a couch; §49.2 with their bake window. */
export function clothTargets(doc: SceneDoc): ClothTarget[] {
  const registry = useAssets.getState().registry;
  const out: ClothTarget[] = [];
  for (const id of doc.order) {
    const e = doc.entities[id];
    if (e?.kind !== 'blanket' || !e.visible || !e.parentId) continue;
    const bed = doc.entities[e.parentId];
    if (bed?.kind !== 'prop') continue;
    const asset = registry?.get(bed.assetId);
    const support = (asset ? blanketSupport(asset) : null) ?? bedSupport(bed.assetId, asset?.dimensions);
    const couchWidth = support.kind === 'couch' ? asset?.dimensions?.[0] : undefined;
    const from = bakeStart(e.bakeFrom, doc.timeline.duration);
    const frames = frameCount(doc.timeline.duration, from);
    out.push({ id, bedId: bed.id, support, ...(couchWidth !== undefined ? { couchWidth } : {}), from, frames });
  }
  return out;
}

function charactersReady(doc: SceneDoc): boolean {
  if (performance.now() - lastChange > LOAD_GRACE_MS) return true;
  return doc.order.every((id) => {
    const e = doc.entities[id];
    if (e?.kind !== 'character' || !e.visible) return true;
    // Timeline and pose clips load lazily: a recording made before they arrive would miss their motion.
    const runtime = characterRuntimes.get(id);
    return runtime !== undefined && runtime.clipLoads.pending === 0;
  });
}

function canSample(): boolean {
  return scanHost() !== null && !playback.get().playing && !isRendering() && !useContacts.getState().running
    && !docs.transaction.active && !useSceneLoading.getState().visible && loadTracker.inFlight === 0
    && useAssets.getState().registry !== null && charactersReady(docs.store.getState().doc);
}

/**
 * Steps the scene through frames 0 … frames − 1 of a window starting at scene second `from` (§49.2; frame f is
 * from + f / 30) in slices (see RESUME_ROLL), calling `onFrame` after each frame is posed (null: a warm-up sweep).
 * Progress runs from `p0` to `p1`. False when it had to stop.
 */
async function sweep(gen: number, from: number, frames: number, onFrame: ((f: number, t: number) => void) | null, p0: number,
  p1: number): Promise<boolean> {
  const host = scanHost();
  if (!host) return false;
  const started = performance.now();
  Object.assign(clothSamplerStats, { slices: 0, resumed: 0, replayed: 0, longestSliceMs: 0, mismatches: 0 });
  forgetPose();
  let f = 0;
  while (f < frames) {
    // PERF6: right after a frame, within the scheduler's budget (a fixed dev budget waits one frame).
    const budget = clothTuning.sliceMs > 0 ? clothTuning.sliceMs : await nextSlice();
    if (clothTuning.sliceMs > 0) await nextFrame();
    if (gen !== generation || !canSample()) return false;
    host.begin();
    clothSampling.active = true;
    beginMeasureSteps();
    const sliceStart = performance.now();
    try {
      resume(host, f, from);
      // A replay is sunk cost: record at least as long as it took (the slice then lasts about twice the replay), so a
      // scene that keeps replaying still records at least half of the time.
      const end = sliceStart + Math.max(budget, 2 * (performance.now() - sliceStart));
      do {
        const t = bakeTimeOf(f, from);
        host.step(t, 1 / CLOTH_FPS);
        onFrame?.(f, t);
        f++;
        sweptFrames++;
      } while (f < frames && performance.now() < end);
      rememberPose();
    } finally {
      endMeasureSteps();
      clothSampling.active = false;
      host.end();
    }
    clothSamplerStats.slices++;
    clothSamplerStats.longestSliceMs = Math.max(clothSamplerStats.longestSliceMs, performance.now() - sliceStart);
    setSamplingProgress(p0 + (p1 - p0) * (f / frames));
  }
  const s = clothSamplerStats;
  console.info(`Blanket cloth: ${onFrame ? 'recorded' : 'warmed up'} ${frames} frames from ${from.toFixed(2)} s in ${s.slices} slices (${s.resumed} resumed, `
    + `${s.replayed} replayed), longest slice ${s.longestSliceMs.toFixed(1)} ms, ${((performance.now() - started) / 1000).toFixed(1)} s`);
  return gen === generation;
}

/**
 * Brings the scene to the state after frame f − 1 of a sequential pass over the window starting at `from`. From
 * frame 0 it settles like the offline renderer (at `from`, §49.2); later slices re-pose frame f − 1 and continue when
 * every character poses exactly as at the end of the last slice with nothing in flight (PERF6), otherwise they replay
 * the RESUME_ROLL frames before f (and from frame 0 settle first) as before.
 */
function resume(host: ScanHost, f: number, from: number): void {
  if (f === 0) {
    for (let i = 0; i < SETTLE_STEPS; i++) host.step(from, SETTLE_DT);
    return;
  }
  let passed = false;
  if (clothTuning.resumeCheck) {
    host.step(bakeTimeOf(f - 1, from), 1 / CLOTH_FPS);
    passed = charactersSettled() && samePose();
    if (passed && !clothTuning.verifyResume) {
      clothSamplerStats.resumed++;
      return;
    }
  }
  const first = Math.max(0, f - RESUME_ROLL);
  if (first === 0) for (let i = 0; i < SETTLE_STEPS; i++) host.step(from, SETTLE_DT);
  for (let k = first; k < f; k++) host.step(bakeTimeOf(k, from), 1 / CLOTH_FPS);
  clothSamplerStats.replayed++;
  if (passed && !samePose()) {
    clothSamplerStats.mismatches++;
    console.warn(`Blanket cloth: the resume check passed at frame ${f}, but the replay poses differently`);
  }
}

/**
 * Characters (runtimes and their loaded clips) of the last warm-up sweeps. Finding (SPEC §44.7): the first pass through
 * the timeline after characters load poses some looping clips differently from every later pass, which is what
 * playback and renders see; so the first recording after a change of characters is preceded by one warm-up sweep
 * (§49.2: one per bake window, `warmedWindows` holds the window starts warmed up for `warmedFor`).
 */
let warmedFor = '';
const warmedWindows = new Set<number>();

/** One recording pass over every baking blanket; false when it had to stop (it will be retried). */
async function samplePass(gen: number): Promise<boolean> {
  const doc = docs.store.getState().doc;
  const recordedAt = editCount();
  const targets = clothTargets(doc);
  keepOnly(new Set(targets.map((t) => t.id)));
  if (targets.length === 0) return true;
  if (!scanHost()) return false;
  const recs = targets.map((target) => ({ target, inputs: emptyInputs(target.frames), slots: new Map() as SlotMap }));
  // §49.2: one sweep (after its warm-up) per bake window; the progress splits evenly between them.
  const windows = [...new Set(targets.map((t) => t.from))].sort((a, b) => a - b);
  setSamplingProgress(0);
  if (warmedFor !== runtimeKey) {
    warmedFor = runtimeKey;
    warmedWindows.clear();
  }
  for (const [w, from] of windows.entries()) {
    const warm = !warmedWindows.has(from);
    const group = recs.filter((r) => r.target.from === from);
    const frames = group[0]?.target.frames ?? 1;
    const p0 = w / windows.length;
    const p1 = (w + 1) / windows.length;
    const pm = warm ? (p0 + p1) / 2 : p0;
    console.info(`Blanket cloth: recording ${frames} frames from ${from.toFixed(2)} s for ${group.length} blanket(s)`
      + `${warm ? ' after a warm-up sweep' : ''}`);
    if (warm) {
      if (!(await sweep(gen, from, frames, null, p0, pm))) return false;
      warmedWindows.add(from);
    }
    const recorded = await sweep(gen, from, frames, (f, t) => {
      const scene = sceneAtPlayhead();
      for (const r of group) recordFrame(r.target, scene, t, r.slots, r.inputs, f);
    }, pm, p1);
    if (!recorded) return false;
  }
  setSamplingProgress(null);
  for (const r of recs) {
    const filled = backfillLateBodies(r.inputs);
    if (filled.length) console.info(`Blanket cloth: body slot(s) ${filled.join(', ')} recorded late, back-filled to frame 0`);
  }
  for (const r of recs) {
    const blanket = doc.entities[r.target.id];
    if (blanket?.kind !== 'blanket') continue;
    const start = blanket.dropIn ? 'drop' : 'shape';
    const statics = bakeStatic(r.target.support, start, fabricOf(blanket, r.target.support).sim, blanket.tuck, r.target.couchWidth);
    await reconcile(r.target, `${doc.meta.createdAt}|${r.target.id}`, statics, r.inputs, r.slots, recordedAt);
  }
  return true;
}

/** A character finished loading, was rebuilt (outfit, body) or got a clip: its proxies may differ, so record again. */
function watchRuntimes(): void {
  const parts: string[] = [];
  for (const [id, runtime] of characterRuntimes.entries()) {
    let n = runtimeIds.get(runtime);
    if (n === undefined) {
      n = ++runtimeCounter;
      runtimeIds.set(runtime, n);
    }
    parts.push(`${id}:${n}:${runtime.clipLoads.finished}`);
  }
  const key = parts.sort().join('|');
  if (key === runtimeKey) return;
  runtimeKey = key;
  generation++;
  wanted = true;
  lastChange = performance.now();
}

async function tick(force = false): Promise<void> {
  watchRuntimes();
  if (running || !wanted) return;
  if (!force && performance.now() - lastChange < DEBOUNCE_MS) return;
  // PERF6: start only once the user paused for a moment (renders force it).
  if (!force && sinceInput() < QUIET_MS) return;
  if (!canSample()) return;
  running = true;
  wanted = false;
  const gen = generation;
  try {
    if (!(await samplePass(gen))) wanted = true;
  } catch (error: unknown) {
    console.warn('Blanket cloth sampling failed', error);
  } finally {
    running = false;
    setSamplingProgress(null);
  }
}

/**
 * Renders wait until every blanket is baked for the current document. §49.2: with a stall timeout (renderWait.ts):
 * the wait goes on while recording or baking advances, and stops after STALL_MS without progress.
 */
async function waitForBakes(onProgress: (stage: string, fraction: number) => void): Promise<void> {
  const mark = (): number => sweptFrames + bakeProgress();
  const timer = new StallTimer(performance.now(), mark());
  if (playback.get().playing) playback.pause();
  while (timer.update(mark(), performance.now())) {
    if (!wanted && !running && !bakesBusy()) return;
    if (wanted && !running) void tick(true);
    onProgress(running ? 'Preparing the blanket' : 'Simulating the blanket', 0);
    await sleep(100);
  }
  // PERF10 (SPEC §45.10): never render the parametric stand-in instead of the bake.
  const now = performance.now();
  const why = timer.reason(now) === 'cap' ? 'the blanket cloth is still baking'
    : `the blanket cloth bake made no progress for ${Math.round(STALL_MS / 1000)} s`;
  throw new RenderNotReadyError([why], timer.waited(now));
}

/** Starts background baking (the viewport mounts it); returns the stop function. */
export function startClothBaking(): () => void {
  lastChange = performance.now();
  wanted = true;
  const unsubscribe = docs.store.subscribe((s, prev) => {
    if (s.doc === prev.doc || !clothRelevant(s.doc, prev.doc)) return;
    markEdited();
    generation++;
    wanted = true;
    lastChange = performance.now();
  });
  const timer = setInterval(() => void tick(), 200);
  const unregister = registerRenderWait(waitForBakes);
  return () => {
    unsubscribe();
    clearInterval(timer);
    unregister();
    generation++;
  };
}

/** Dev/QA: resolves once nothing is left to sample or bake (or after `timeoutMs`). */
export async function clothSettled(timeoutMs = 120_000): Promise<boolean> {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    if (!wanted && !running && !bakesBusy()) return true;
    if (wanted && !running) void tick(true);
    await sleep(100);
  }
  return false;
}

/**
 * Dev/QA: poses scene time t through the scan host after settling there (`steps` steps of `dt`) and returns how far
 * the body proxies are from the live pose (as shown now) and from the recording of the first baking blanket.
 */
export function clothProbeStep(t: number, dt = SETTLE_DT, steps = SETTLE_STEPS): Record<string, unknown> | null {
  const doc = docs.store.getState().doc;
  const target = clothTargets(doc)[0];
  const host = scanHost();
  const slots = target ? bakeSlots(target.id) : null;
  if (!target || !host || !slots) return null;
  const live = emptyInputs(1);
  recordFrame(target, sceneAtPlayhead(), playback.get().time, slots, live, 0, false);
  const stepped = emptyInputs(1);
  host.begin();
  try {
    for (let i = 0; i < steps; i++) host.step(t, dt);
    host.step(t, 1 / CLOTH_FPS);
    recordFrame(target, sceneAtPlayhead(), t, slots, stepped, 0, false);
  } finally {
    host.end();
  }
  let liveDiff = { diff: 0, slot: -1, component: -1 };
  for (let i = 0; i < live.capsules.length; i++) {
    const d = Math.abs(live.capsules[i]! - stepped.capsules[i]!);
    if (d > liveDiff.diff) liveDiff = { diff: d, slot: Math.floor(i / 7), component: i % 7 };
  }
  return { t, dt, steps, steppedVsLive: liveDiff, steppedVsRecorded: diffRecorded(target.id, stepped, t), liveVsRecorded: diffRecorded(target.id, live, t) };
}

/** Dev/QA: like clothProbeStep, but steps sequentially at 30 Hz from `from` (after a settle there) up to t. */
export function clothProbeSequential(t: number, from = 0): Record<string, unknown> | null {
  const doc = docs.store.getState().doc;
  const target = clothTargets(doc)[0];
  const host = scanHost();
  const slots = target ? bakeSlots(target.id) : null;
  if (!target || !host || !slots) return null;
  const stepped = emptyInputs(1);
  host.begin();
  try {
    for (let i = 0; i < SETTLE_STEPS; i++) host.step(from, SETTLE_DT);
    const n = Math.round((t - from) * CLOTH_FPS);
    for (let k = 0; k <= n; k++) host.step(from + k / CLOTH_FPS, 1 / CLOTH_FPS);
    recordFrame(target, sceneAtPlayhead(), t, slots, stepped, 0, false);
  } finally {
    host.end();
  }
  return { t, from, steppedVsRecorded: diffRecorded(target.id, stepped, t) };
}
