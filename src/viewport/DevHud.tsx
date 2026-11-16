// Performance HUD (SPEC §15, B18): fps (average and 1% low over the last 240 frames), frame time, draw calls and
// triangles of the whole frame, renderer object counts, a GPU memory estimate, the adaptive quality step and the
// character count. `PerfProbe` lives inside the Canvas and feeds src/viewport/perf/perfStats.ts; `DevHud` is the DOM
// overlay that shows it twice a second. Dev builds always; production builds with `?perf` in the URL. BL1: the
// blanket CPU time per frame (all blankets, smoothed) while a blanket is in the scene (budget 1.5 ms, SPEC §28).
// PERF1 (SPEC §45.1): GPU ms per pass (timer queries, alternating frames; "GPU n/a" without the extension), CPU ms
// per frame driver, shadow and scene renders per frame, long animation frames and a "Copy perf report" button. The
// probe never times a render session's steps. The memory walk runs when the browser is idle, every 10 s.
// PERF4 (SPEC §45.4): main-pass and shadow-map triangles, characters per SMOOTH1 level and passes run / kept.
// PERF5 (SPEC §45.5): frames drawn per second (0 when idle), the editor tier and what holds frames; frame times skip the
// pause before a demand frame. PERF11 (SPEC §45.11): packed morph textures, evictable caches and staged swaps.
// PERF13 (SPEC §45.13): the perf gate's counter readings (`perf.counted()`) and the bench's GPU sync (`?benchSync`).
import { addAfterEffect, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef, useState } from 'react';
import type { Mesh, Material, Object3D } from 'three';
import { useDoc } from '../app/editorStore.ts';
import { costController, isRenderSession, qualityStore, rungById } from '../quality/index.ts';
import { offlineFrame } from './offline/renderState.ts';
import { cpuScopes } from './perf/cpuScopes.ts';
import { estimateGpuMemory, framebufferBytes } from './perf/gpuMemory.ts';
import { gpuTimer } from './perf/gpuTimer.ts';
import { loaf } from './perf/loaf.ts';
import { instrumentComposer, instrumentRenderer, renderCounters } from './perf/passHooks.ts';
import { perf, type PassTable, type PerfSnapshot } from './perf/perfStats.ts';
import { rendererName } from './perf/rendererName.ts';
import { particleDepthStats } from './particles/depthStats.ts';
import { frameScissor } from './postfx/frameScissor.ts';
import { blanketTiming } from './views/blanketBodies.ts';
import { characterRuntimes } from './views/characterRuntimes.ts';
import { drawnFrames } from './frames/drawnFrames.ts';
import { measureSteps } from './frames/measureSteps.ts';
import { MemoryLine } from './memory/MemoryLine.tsx';
import { cellCullingStats } from './room/cellCulling.ts';
import { useHouseStream } from './room/houseStream.ts';

/** Seconds between two scene walks for the memory estimate (run when the browser is idle). */
const MEMORY_EVERY = 10;

/** True when the HUD shows: always in dev, with `?perf` in production. */
export function perfHudEnabled(): boolean {
  return import.meta.env.DEV || new URLSearchParams(window.location.search).has('perf');
}

/** Visible meshes with a transmission material (each costs three.js an opaque pre-pass). */
function countTransmission(scene: Object3D): number {
  let n = 0;
  scene.traverseVisible((object) => {
    const material = (object as Mesh).material as Material | Material[] | undefined;
    if (!material) return;
    for (const m of Array.isArray(material) ? material : [material]) {
      if (((m as Material & { transmission?: number }).transmission ?? 0) > 0) n++;
    }
  });
  return n;
}


export function PerfProbe() {
  const last = useRef(0);
  const get = useThree((s) => s.get);
  // tools/bench.ts reads the numbers through window.ssPerf (also in production builds opened with ?perf).
  useEffect(() => {
    (window as unknown as { ssPerf: typeof perf }).ssPerf = perf;
  }, []);
  // PERF1: GPU timer, pass wrappers, CPU scopes and the long-frame observer for as long as the probe is mounted.
  useEffect(() => {
    const { gl } = get();
    const context = gl.getContext() as WebGL2RenderingContext;
    perf.state.renderer = rendererName(context);
    // PERF9: the frame timing (AdaptiveQuality.tsx) owns the timer's frames; the probe asks for per-pass segments.
    gpuTimer.segmentsWanted = true;
    instrumentRenderer(gl, () => get().scene);
    cpuScopes.enabled = true;
    loaf.start();
    // PERF13: `?benchSync` (npm run bench -- --gpu) waits for the GPU after every frame. Headless Chromium has no
    // present backpressure, so without it the CPU runs frames ahead of the GPU and the fps say nothing; with it a frame
    // costs CPU + GPU in series (a slightly conservative fps).
    const sync = new URLSearchParams(window.location.search).has('benchSync');
    const removeAfter = addAfterEffect(() => {
      if (!isRenderSession()) cpuScopes.endFrame();
      if (sync && !isRenderSession()) context.finish();
    });
    let idle = 0;
    const memory = window.setInterval(() => {
      const walk = (): void => {
        const { scene, gl: renderer } = get();
        const canvas = renderer.domElement;
        perf.state.memory = estimateGpuMemory(scene);
        perf.state.framebufferBytes = framebufferBytes(canvas.width, canvas.height);
        perf.state.transmission = countTransmission(scene);
      };
      if ('requestIdleCallback' in window) idle = window.requestIdleCallback(walk, { timeout: 2000 });
      else walk();
    }, MEMORY_EVERY * 1000);
    return () => {
      removeAfter();
      window.clearInterval(memory);
      if (idle && 'cancelIdleCallback' in window) window.cancelIdleCallback(idle);
      cpuScopes.enabled = false;
      gpuTimer.segmentsWanted = false;
    };
  }, [get]);
  // The post stack renders several passes per frame: count the whole frame (shadows, scene, AO, effects), not
  // only the last pass. Runs before every other frame callback: read last frame's totals, then reset.
  useFrame(({ gl }) => {
    // PERF6: the cloth sampler's measure steps are not frames (the next frame's time includes them).
    if (measureSteps.active) return;
    const now = performance.now();
    // PERF5: the first frame after the demand loop stopped measures the pause, not a frame.
    if (last.current > 0 && !drawnFrames.newBurst) perf.frame(now - last.current);
    last.current = now;
    const s = perf.state;
    gl.info.autoReset = false;
    s.calls = gl.info.render.calls;
    s.triangles = gl.info.render.triangles;
    s.glGeometries = gl.info.memory.geometries;
    s.glTextures = gl.info.memory.textures;
    s.programs = gl.info.programs?.length ?? 0;
    gl.info.reset();
    s.shadowRenders = renderCounters.shadowRenders;
    s.sceneRenders = renderCounters.sceneRenders;
    s.mainTriangles = renderCounters.mainTriangles;
    s.shadowTriangles = renderCounters.shadowTriangles;
    renderCounters.reset();
    const canvas = gl.domElement;
    s.width = canvas.width;
    s.height = canvas.height;
    s.dpr = gl.getPixelRatio();
    let characters = 0;
    for (const _entry of characterRuntimes.entries()) characters += 1;
    s.characters = characters;
    s.blanketMs = blanketTiming.avg;
    perf.counted();
    // PERF1: never time a render session's steps (the exact path stays untouched).
    if (isRenderSession()) return;
    instrumentComposer(offlineFrame.composer);
    cpuScopes.beginFrame();
  }, -1000);
  return null;
}

const ms = (v: number): string => v.toFixed(v >= 10 ? 0 : 1);

/** PERF9: the engaged rungs and the controller's last cost (re-rendered with the HUD twice a second). */
function AdaptiveLine() {
  const q = qualityStore.getState();
  const labels = q.rungs.map((id) => rungById(id)?.label ?? id);
  const m = costController.last;
  const cost = m ? ` · cost ${ms(m.costMs)} ms (${m.bottleneck}${m.source === 'interval' ? ', interval' : ''})` : '';
  return (
    <span title={`PERF9 adaptive quality${q.pinned ? ' (pinned)' : ''}: ${labels.length ? labels.join(' · ') : 'full'}${cost}`} data-testid="hud-adaptive">
      Q{q.adaptive}{m ? ` ${ms(m.costMs)}ms ${m.bottleneck}` : ''}
    </span>
  );
}

/** HOUSE3 (SPEC §47.4): in a house, rooms drawn by the main view (cell culling) and rooms loaded (streaming). */
function RoomsLine() {
  const stream = useHouseStream();
  if (stream.phase === 'off') return null;
  const { rooms, drawn, culled } = cellCullingStats;
  return (
    <span data-testid="hud-rooms" title="HOUSE3: rooms drawn by the main view / rooms of the house (objects culled) · rooms loaded / rooms">
      rooms {drawn}/{rooms} drawn ({culled} culled) · {stream.loaded}/{stream.cells} loaded{stream.phase === 'done' ? '' : ` (${stream.phase})`}
    </span>
  );
}

function PassRows({ table }: { table: PassTable }) {
  const gpu = table.gpu.filter((r) => r.ms >= 0.05).slice(0, 6);
  const cpu = table.cpu.filter((r) => r.ms >= 0.05).slice(0, 5);
  return (
    <>
      <span className="dev-hud__break" />
      <span className="dev-hud__label" data-testid="hud-gpu" title={`GPU time per pass (timer queries, results ${table.gpuLag} frames late)`}>
        {table.gpuAvailable ? `GPU ${ms(table.gpuFrameMs)} ms:` : 'GPU n/a'}
      </span>
      {gpu.map((r) => <span key={`g${r.label}`}>{r.label} {ms(r.ms)}</span>)}
      <span className="dev-hud__break" />
      <span className="dev-hud__label" title="CPU time per frame driver">CPU {ms(table.cpuFrameMs)} ms:</span>
      {cpu.map((r) => <span key={`c${r.label}`}>{r.label} {ms(r.ms)}</span>)}
    </>
  );
}

export function DevHud() {
  const [snap, setSnap] = useState<PerfSnapshot>(() => perf.snapshot());
  const [table, setTable] = useState<PassTable>(() => perf.passes());
  const [copied, setCopied] = useState(false);
  const hasBlanket = useDoc((s) => Object.values(s.doc.entities).some((e) => e.kind === 'blanket'));
  useEffect(() => {
    const timer = window.setInterval(() => {
      setSnap(perf.snapshot());
      setTable(perf.passes());
    }, 500);
    return () => window.clearInterval(timer);
  }, []);
  const copy = (): void => {
    void navigator.clipboard?.writeText(JSON.stringify(perf.report(), null, 2)).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <div className="dev-hud" data-testid="dev-hud">
      <span title="PERF5: frames drawn in the last second (the demand loop draws nothing while idle)" data-testid="hud-drawn">{snap.drawnPerSecond} drawn/s</span>
      <span title={`PERF5: the editor tier${snap.frameHolds.length ? ` · frames held by ${snap.frameHolds.join(', ')}` : ''}`}>{snap.tier}</span>
      <span title="Average fps over the last 240 drawn frames">{snap.fps.toFixed(0)} fps</span>
      <span title="1% low: fps of the 99th-percentile frame">{snap.low1Fps.toFixed(0)} low</span>
      <span title="Average and 99th-percentile frame time">{snap.avgMs.toFixed(1)}/{snap.p99Ms.toFixed(1)} ms</span>
      <span>{snap.calls} draws</span>
      <span>{(snap.triangles / 1000).toFixed(1)}k tris</span>
      <span title="PERF4: triangles of the main pass / of the shadow maps">main {(snap.mainTriangles / 1000).toFixed(0)}k / shadow {(snap.shadowTriangles / 1000).toFixed(0)}k</span>
      {snap.smooth.level1 + snap.smooth.level2 + snap.smooth.ran + snap.smooth.skipped > 0 && (
        <span title="PERF4 SMOOTH1: characters at level 1 / level 2 (off screen), meshes whose passes ran / were skipped (unchanged)">
          L1 {snap.smooth.level1} L2 {snap.smooth.level2}{snap.smooth.offScreen > 0 ? ` (${snap.smooth.offScreen} off)` : ''} · passes {snap.smooth.ran} run / {snap.smooth.skipped} kept
        </span>
      )}
      {snap.springs.posed + snap.springs.skipped > 0 && (
        <span title="PERF7: spring pose samples this frame (held: windows still refining, frozen: interaction) · characters posed / kept unchanged">
          springs {snap.springs.poses}{snap.springs.held > 0 ? ` (${snap.springs.held} held)` : ''}{snap.springs.frozen > 0 ? ` (${snap.springs.frozen} frozen)` : ''} · pose {snap.springs.posed} / {snap.springs.skipped} kept
        </span>
      )}
      <span title="Shadow map renders per frame (a point light's cube counts 6) / renders of the scene">{snap.shadowRenders} shadow / {snap.sceneRenders} scene</span>
      {snap.shadowCached + snap.shadowUpdated > 0 && (
        <span title="PERF2 shadow cache: maps kept from an earlier frame / maps rendered this frame">maps {snap.shadowCached} kept / {snap.shadowUpdated} new</span>
      )}
      {snap.transmission > 0 && <span title="Visible glass with transmission (adds an opaque pre-pass)">glass {snap.transmission}</span>}
      <span title="Drawing-buffer pixel ratio (PERF3: Preview caps the device ratio at 1 on integrated GPUs, 1.25 otherwise)">dpr {perf.state.dpr.toFixed(2)}</span>
      {particleDepthStats.source !== 'off' && (
        <span title="PERF3 soft-particle depth: the composer's depth, a casters-only prepass (editor) or the full prepass">pdepth {particleDepthStats.source}</span>
      )}
      {frameScissor.active() && <span title="PERF3: look-through shades only the camera frame">frame only</span>}
      <span title="Renderer geometries / textures / shader programs">{snap.glGeometries}g {snap.glTextures}t {snap.programs}p</span>
      <span title="Estimated GPU memory (buffers, textures, shadow maps, drawing buffer, post targets)">~{snap.gpuMb.toFixed(0)} MB</span>
      <MemoryLine />
      <AdaptiveLine />
      <RoomsLine />
      <span>{snap.characters} chars</span>
      {snap.longFrames > 0 && <span title="Long animation frames (over 50 ms) since load">{snap.longFrames} long</span>}
      {hasBlanket && <span data-testid="hud-blanket">blanket {snap.blanketMs.toFixed(2)} ms</span>}
      <button type="button" className="dev-hud__copy" onClick={copy} title="Copy a JSON perf report (passes, long frames, scene) to the clipboard">
        {copied ? 'copied' : 'copy report'}
      </button>
      <PassRows table={table} />
    </div>
  );
}
