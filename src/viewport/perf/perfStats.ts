// Perf numbers shared by the probe inside the Canvas (DevHud.tsx), the HUD overlay, the dev hook
// (window.ssApp.perf) and the benchmark (tools/bench.ts). B18, SPEC §15: fps and frame times, draw calls and
// triangles of the whole frame (every pass), renderer object counts, a GPU memory estimate and the adaptive level.
// PERF1 (SPEC §45.1): GPU ms per pass (gpuTimer.ts), CPU ms per frame driver (cpuScopes.ts), shadow and scene renders
// per frame, long animation frames (loaf.ts) and a JSON perf report (`ssPerf.report()`, the HUD's copy button).
// PERF13 (SPEC §45.13): the perf gate's readings (`counters`: per-frame maxima over held frames, `quiet`: waits until the
// demand loop stopped drawing) for tools/perfGate.ts.
import { docs } from '../../document/store.ts';
import { qualityStore, rungById } from '../../quality/index.ts';
import { type CounterSample, emptyCounters, maxInto } from './budgets.ts';
import { cpuScopes } from './cpuScopes.ts';
import { FrameRing, type FrameSummary, summarizeFrames, type TableRow } from './frameStats.ts';
import type { GpuMemoryEstimate } from './gpuMemory.ts';
import { gpuTimer } from './gpuTimer.ts';
import { loaf, type LongFrame } from './loaf.ts';
import { shadowPassStats } from '../shadows/stats.ts';
import { subdivFrameStats } from '../subdiv/stats.ts';
import { springFrameStats } from '../../character/springs/stats.ts';
import { drawnFrames } from '../frames/drawnFrames.ts';
import { frameActivity, holdFrames } from '../frames/activity.ts';

export interface PassTable {
  /** False when EXT_disjoint_timer_query_webgl2 is missing ("GPU n/a"). */
  gpuAvailable: boolean;
  /** Average whole-frame GPU ms (even frames). */
  gpuFrameMs: number;
  /** Exclusive GPU ms per pass (odd frames), largest first. */
  gpu: TableRow[];
  /** Frames between a query and its result. */
  gpuLag: number;
  /** Average CPU ms of the frame and per frame driver, largest first. */
  cpuFrameMs: number;
  cpu: TableRow[];
}

export interface PerfSnapshot extends FrameSummary {
  calls: number;
  triangles: number;
  /** Renderer-side counts (gl.info.memory and compiled programs). */
  glGeometries: number;
  glTextures: number;
  programs: number;
  /** Estimated GPU memory in MB (scene buffers, textures, shadow maps, drawing buffer and post targets). */
  gpuMb: number;
  memory: GpuMemoryEstimate | null;
  adaptive: number;
  characters: number;
  blanketMs: number;
  width: number;
  height: number;
  /** PERF1: shadow map renders per frame (a point light's cube counts 6) and renders of the main scene. */
  shadowRenders: number;
  sceneRenders: number;
  /** PERF2: shadow maps the cache kept / rendered in the last frame. */
  shadowCached: number;
  shadowUpdated: number;
  /** PERF4: triangles of the main pass and of the shadow maps; SMOOTH1 levels, passes run and skipped. */
  mainTriangles: number;
  shadowTriangles: number;
  smooth: { level1: number; level2: number; offScreen: number; ran: number; skipped: number };
  /** PERF7: spring pose samples this frame, characters holding / frozen, characters posed / kept (dirty signature). */
  springs: { poses: number; held: number; frozen: number; posed: number; skipped: number };
  /** PERF1: visible transmission (physical glass) meshes: each one costs a hidden opaque pre-pass. */
  transmission: number;
  /** PERF1: GPU and CPU time per pass and system. */
  gpuFrameMs: number;
  gpuAvailable: boolean;
  /** PERF1: long animation frames seen since load. */
  longFrames: number;
  /** PERF5: frames drawn during the last second (0 when the idle editor draws nothing), the tier and the frame holds. */
  drawnPerSecond: number;
  tier: string;
  frameHolds: string[];
}

interface PerfState {
  ring: FrameRing;
  calls: number;
  triangles: number;
  glGeometries: number;
  glTextures: number;
  programs: number;
  memory: GpuMemoryEstimate | null;
  framebufferBytes: number;
  characters: number;
  blanketMs: number;
  width: number;
  height: number;
  shadowRenders: number;
  sceneRenders: number;
  mainTriangles: number;
  shadowTriangles: number;
  transmission: number;
  /** PERF1: the GPU's name and the canvas pixel ratio (perf report). */
  renderer: string;
  dpr: number;
  /** Frame times of a running capture (benchmark), or null. */
  capture: number[] | null;
  /** PERF13: the per-frame counter maxima of a running gate reading and the frames it saw, or null. */
  counters: { max: CounterSample; frames: number } | null;
}

const state: PerfState = {
  ring: new FrameRing(240), calls: 0, triangles: 0, glGeometries: 0, glTextures: 0, programs: 0, memory: null,
  framebufferBytes: 0, characters: 0, blanketMs: 0, width: 0, height: 0, shadowRenders: 0, sceneRenders: 0, mainTriangles: 0,
  shadowTriangles: 0,
  transmission: 0, renderer: '', dpr: 1, capture: null, counters: null,
};

const MB = 1024 * 1024;

function snapshotOf(summary: FrameSummary): PerfSnapshot {
  const m = state.memory;
  const bytes = (m ? m.geometryBytes + m.textureBytes + m.shadowBytes : 0) + state.framebufferBytes;
  const s = subdivFrameStats;
  return {
    ...summary, calls: state.calls, triangles: state.triangles, glGeometries: state.glGeometries, glTextures: state.glTextures,
    programs: state.programs, gpuMb: bytes / MB, memory: m, adaptive: qualityStore.getState().adaptive,
    characters: state.characters, blanketMs: state.blanketMs, width: state.width, height: state.height,
    shadowRenders: state.shadowRenders, sceneRenders: state.sceneRenders, transmission: state.transmission,
    shadowCached: shadowPassStats.cached, shadowUpdated: shadowPassStats.updated,
    mainTriangles: state.mainTriangles, shadowTriangles: state.shadowTriangles,
    smooth: { level1: s.level1, level2: s.level2, offScreen: s.offScreen, ran: s.ran, skipped: s.skipped },
    springs: {
      poses: springFrameStats.poses, held: springFrameStats.held, frozen: springFrameStats.frozen,
      posed: springFrameStats.posed, skipped: springFrameStats.skipped,
    },
    gpuFrameMs: gpuTimer.table().frameMs, gpuAvailable: gpuTimer.available, longFrames: loaf.count(),
    drawnPerSecond: drawnFrames.perSecond(), tier: qualityStore.getState().tier, frameHolds: frameActivity.holds(),
  };
}

function passTable(): PassTable {
  const gpu = gpuTimer.table();
  return {
    gpuAvailable: gpuTimer.available, gpuFrameMs: gpu.frameMs, gpu: gpu.rows, gpuLag: gpuTimer.lag,
    cpuFrameMs: cpuScopes.frameMs(), cpu: cpuScopes.rows(),
  };
}

/** The perf report (JSON): what lags right now, on this machine, in this scene. */
export interface PerfReport {
  date: string;
  build: 'dev' | 'prod';
  fingerprint: { renderer: string; userAgent: string; dpr: number; devicePixelRatio: number; width: number; height: number; mode: string; adaptive: string; tier: string };
  frame: PerfSnapshot;
  passes: PassTable;
  longFrames: readonly LongFrame[];
  scene: { name: string; characters: number; garments: number; lights: number; emitters: number; blankets: number; props: number };
}

function sceneSummary(): PerfReport['scene'] {
  const doc = docs.store.getState().doc;
  const entities = Object.values(doc.entities);
  const count = (kind: string): number => entities.filter((e) => e.kind === kind).length;
  const garments = entities.reduce((n, e) => n + (e.kind === 'character' ? e.outfit.items.length : 0), 0);
  return {
    name: doc.meta.name, characters: count('character'), garments, lights: count('light'), emitters: count('emitter'),
    blankets: count('blanket'), props: count('prop'),
  };
}

export const perf = {
  /** Written by the probe once per frame. */
  state,
  /** Records one frame (the probe). */
  frame(ms: number): void {
    state.ring.push(ms);
    state.capture?.push(ms);
  },
  /** PERF13: the probe wrote the last frame's counters (the gate keeps their maxima). */
  counted(): void {
    const reading = state.counters;
    if (!reading) return;
    maxInto(reading.max, {
      draws: state.calls, triangles: state.triangles, mainTriangles: state.mainTriangles, shadowTriangles: state.shadowTriangles,
      shadowRenders: state.shadowRenders, sceneRenders: state.sceneRenders, programs: state.programs,
    });
    reading.frames++;
  },
  /** PERF13: frames drawn since load. */
  drawnTotal(): number {
    return drawnFrames.total;
  },
  /**
   * PERF13 (perf gate): holds frames until `frames` frames were counted (or `timeoutMs` passed) and returns the
   * per-frame maxima of the deterministic counters (draws, triangles per pass, shadow and scene renders, programs).
   */
  async counters(frames: number, timeoutMs = 180_000): Promise<{ counters: CounterSample; frames: number }> {
    const reading = { max: emptyCounters(), frames: 0 };
    state.counters = reading;
    const release = holdFrames('perf gate');
    const started = performance.now();
    try {
      while (reading.frames < frames && performance.now() - started < timeoutMs) {
        await new Promise((resolve) => window.setTimeout(resolve, 50));
      }
    } finally {
      release();
      state.counters = null;
    }
    return { counters: { ...reading.max }, frames: reading.frames };
  },
  /**
   * PERF13: resolves once no frame was drawn for `quietMs` (the demand loop stopped: settle tails, shadow settle frames
   * and spring windows are done), with the time it took; `quiet` false when frames still came after `timeoutMs`.
   */
  async quiet(quietMs: number, timeoutMs: number): Promise<{ quiet: boolean; waitedMs: number }> {
    const started = performance.now();
    let total = drawnFrames.total;
    let since = started;
    for (;;) {
      await new Promise((resolve) => window.setTimeout(resolve, 100));
      const now = performance.now();
      if (drawnFrames.total !== total) {
        total = drawnFrames.total;
        since = now;
      } else if (now - since >= quietMs) return { quiet: true, waitedMs: now - started };
      if (now - started > timeoutMs) return { quiet: false, waitedMs: now - started };
    }
  },
  /** The numbers over the last 240 frames. */
  snapshot(): PerfSnapshot {
    return snapshotOf(state.ring.summary());
  },
  /** PERF1: GPU ms per pass and CPU ms per system. */
  passes(): PassTable {
    return passTable();
  },
  /** PERF1: the full report (the HUD's "Copy perf report"). */
  report(): PerfReport {
    const q = qualityStore.getState();
    return {
      date: new Date().toISOString(),
      build: import.meta.env.DEV ? 'dev' : 'prod',
      fingerprint: {
        renderer: state.renderer, userAgent: navigator.userAgent, dpr: state.dpr, devicePixelRatio: window.devicePixelRatio,
        width: state.width, height: state.height, mode: q.mode === 'final' ? `final ${q.finalQuality}` : q.mode,
        adaptive: `Q${q.adaptive} (${q.rungs.map((id) => rungById(id)?.label ?? id).join(', ') || 'full'})`, tier: q.tier,
      },
      frame: perf.snapshot(),
      passes: passTable(),
      longFrames: loaf.worst(),
      scene: sceneSummary(),
    };
  },
  /** PERF5: frames drawn during `seconds` with no hold of its own (the idle editor draws none). */
  async idleFrames(seconds: number): Promise<number> {
    const before = drawnFrames.total;
    await new Promise((resolve) => window.setTimeout(resolve, seconds * 1000));
    return drawnFrames.total - before;
  },
  /** Benchmark: records every frame for `seconds`, then returns the numbers over exactly those frames. */
  async capture(seconds: number): Promise<PerfSnapshot> {
    state.capture = [];
    // PERF5: a capture measures steady frames: the demand loop draws every refresh while it runs.
    const release = holdFrames('perf capture');
    try {
      await new Promise((resolve) => window.setTimeout(resolve, seconds * 1000));
    } finally {
      release();
    }
    const frames = state.capture ?? [];
    state.capture = null;
    return snapshotOf(summarizeFrames(frames));
  },
};
