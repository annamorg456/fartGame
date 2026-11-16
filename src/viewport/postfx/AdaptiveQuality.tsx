// Adaptive quality (SPEC §15; PERF9, SPEC §45.9): the editor's pixel ratio from the quality profile, the frame timing
// and the cost controller.
// PERF1: the pixel ratio comes from the quality profile (a fixed ratio in renders, device × render scale capped at the
// profile's maximum in the editor). PERF3: the device ratio is capped by the profile's dprCap first.
// PERF9: drei's PerformanceMonitor (fps averages over 2.5 s, a permanent fallback after 6 flips) is replaced by the
// cost controller (src/quality/controller.ts). The frame timing here runs for the viewport's life, in production too:
// the GPU timer's whole-frame query (the perf probe adds segments in dev and with ?perf), the CPU work from the first
// frame callback to after the render, and the interval between continuous frames (the fallback without timer
// queries). The controller decides while frames come continuously (playing, interacting) in Preview, Solid and
// progressive Final; never while a render session, a measure step, the loading screen or a pin owns the frames.
// It re-arms (fresh samples) when the tier, the mode, the target or the loading screen changes. The 'auto' battery
// saver follows the Battery Status API where it exists.
import { addAfterEffect, useFrame, useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import {
  classifyGpu, costController, isRenderSession, qualityRungs, qualityStore, targetFpsOf,
} from '../../quality/index.ts';
import { drawnFrames } from '../frames/drawnFrames.ts';
import { measureSteps } from '../frames/measureSteps.ts';
import { quality, useQuality, useQualitySettings } from '../lighting/quality.ts';
import { useSceneLoading } from '../loading/sceneLoading.ts';
import { gpuTimer } from '../perf/gpuTimer.ts';
import { rendererName } from '../perf/rendererName.ts';

interface BatteryLike extends EventTarget {
  charging: boolean;
}

/** Frame timing state (one viewport). */
const timing = { start: 0, last: 0, key: '' };

/** True when the controller should measure and decide now. */
function controllerActive(): boolean {
  const s = qualityStore.getState();
  if (s.session || s.pinned || s.settings.adaptive === false || s.tier === 'idle') return false;
  if (useSceneLoading.getState().visible) return false;
  return s.mode !== 'final' || s.settings.progressiveFinal !== false;
}

/** What re-arms the controller when it changes. */
function measureKey(): string {
  const s = qualityStore.getState();
  return `${s.tier}|${s.mode}|${s.finalQuality}|${targetFpsOf(s.settings, s.onBattery)}|${useSceneLoading.getState().visible}`;
}

export function AdaptiveQuality() {
  const setDpr = useThree((s) => s.setDpr);
  const gl = useThree((s) => s.gl);
  const { renderScale, pixelRatio, maxPixelRatio, dprCap } = useQualitySettings();
  // B15: an offline render owns the pixel ratio; the ratio comes back when it ends.
  const offline = useQuality((s) => s.session !== null);
  const saver = useQuality((s) => s.settings.batterySaver ?? 'off');

  useEffect(() => {
    quality.setGpu(classifyGpu(rendererName(gl.getContext())));
  }, [gl]);

  useEffect(() => {
    if (offline) return;
    const device = Math.min(window.devicePixelRatio || 1, dprCap);
    setDpr(pixelRatio ?? Math.min(maxPixelRatio, device * renderScale));
  }, [setDpr, renderScale, pixelRatio, maxPixelRatio, dprCap, offline]);

  // PERF9: the frame timing for the viewport's life (the GPU timer's frames; the perf probe only adds segments).
  useEffect(() => {
    costController.gpuAvailable = gpuTimer.start(gl.getContext() as WebGL2RenderingContext);
    gpuTimer.onFrame = (ms, startedAt) => costController.pushGpu(startedAt, ms);
    const removeAfter = addAfterEffect(() => {
      gpuTimer.endFrame();
      if (timing.start === 0) return;
      const now = performance.now();
      costController.pushCpu(timing.start, now - timing.start);
      timing.start = 0;
      if (!controllerActive()) return;
      const s = qualityStore.getState();
      const step = costController.decide(now, 1000 / targetFpsOf(s.settings, s.onBattery), s.rungs, qualityRungs());
      if (!step) return;
      const next = step.release ? s.rungs.filter((id) => id !== step.release) : [...s.rungs, ...step.engage];
      quality.setRungs(next);
    });
    return () => {
      removeAfter();
      gpuTimer.onFrame = null;
      gpuTimer.stop();
      costController.gpuAvailable = false;
    };
  }, [gl]);

  // First of every frame (before the invalidate hub at -1500): open the GPU frame, note the CPU start and interval.
  useFrame(() => {
    timing.start = 0;
    if (measureSteps.active || isRenderSession()) return;
    gpuTimer.beginFrame();
    const now = performance.now();
    const key = measureKey();
    if (key !== timing.key) {
      timing.key = key;
      costController.rearm(now);
    }
    if (!controllerActive()) {
      timing.last = 0;
      return;
    }
    timing.start = now;
    if (timing.last > 0 && !drawnFrames.newBurst) costController.pushInterval(now, now - timing.last);
    timing.last = now;
  }, -2000);

  // PERF9: the 'auto' battery saver follows the power source (Chromium's Battery Status API; elsewhere never on battery).
  useEffect(() => {
    if (saver !== 'auto') return;
    const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryLike> };
    if (!nav.getBattery) return;
    let battery: BatteryLike | null = null;
    const update = (): void => {
      if (battery) quality.setOnBattery(!battery.charging);
    };
    let cancelled = false;
    void nav.getBattery().then((b) => {
      if (cancelled) return;
      battery = b;
      b.addEventListener('chargingchange', update);
      update();
    }).catch(() => undefined);
    return () => {
      cancelled = true;
      battery?.removeEventListener('chargingchange', update);
    };
  }, [saver]);

  return null;
}
