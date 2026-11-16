import { afterEach, describe, expect, it } from 'vitest';
import { CostController, HOLD_MS, OVER } from './controller.ts';
import { DEFAULT_EDITOR_SETTINGS, editorProfile, targetFpsOf } from './editor.ts';
import { renderProfile } from './render.ts';
import { QUALITY_PRESETS } from '../export/quality.ts';
import { profileDiff } from './profile.ts';
import { profileFor } from './store.ts';
import { applyRungs, ladderRungs, qualityRungs, registerRung, resetRungs } from './rungs.ts';

interface Sim {
  gpu: number;
  cpu: number;
}

/**
 * A frame loop driven by a cost model: each engaged rung divides its resource's cost by (1 − estimate). GPU results
 * arrive three frames late, keyed by the frame's start time, as the viewport feeds them.
 */
function simulate(base: (t: number) => Sim, options: { targetFps?: number; durationMs?: number; gpuTimer?: boolean } = {}) {
  const c = new CostController();
  c.gpuAvailable = options.gpuTimer ?? true;
  const rungs = qualityRungs();
  const budget = 1000 / (options.targetFps ?? 30);
  let engaged: string[] = [];
  const lagged: Array<{ at: number; ms: number; due: number }> = [];
  const log: Array<{ t: number; cost: number; engaged: string[] }> = [];
  let t = 0;
  while (t < (options.durationMs ?? 3000)) {
    const b = base(t);
    let gpu = b.gpu;
    let cpu = b.cpu;
    for (const r of rungs) if (engaged.includes(r.id)) {
      if (r.relieves === 'gpu') gpu *= 1 - r.estimate;
      else cpu *= 1 - r.estimate;
    }
    const frame = Math.max(gpu, cpu, 1000 / 60);
    c.pushCpu(t, cpu);
    if (c.gpuAvailable) lagged.push({ at: t, ms: gpu, due: t + 3 * frame });
    for (let i = lagged.length - 1; i >= 0; i--) {
      const s = lagged[i]!;
      if (s.due <= t) {
        c.pushGpu(s.at, s.ms);
        lagged.splice(i, 1);
      }
    }
    if (t > 0) c.pushInterval(t, frame);
    log.push({ t, cost: Math.max(gpu, cpu), engaged: [...engaged] });
    const step = c.decide(t + cpu, budget, engaged, rungs);
    if (step) engaged = step.release ? engaged.filter((id) => id !== step.release) : [...engaged, ...step.engage];
    t += frame;
  }
  return { c, log, engaged: () => engaged, budget };
}

afterEach(() => resetRungs());

describe('cost controller (PERF9)', () => {
  it('a GPU overload reaches the target within a second, with GPU rungs only', () => {
    const { log, budget } = simulate(() => ({ gpu: 80, cpu: 8 }), { durationMs: 1500 });
    const reached = log.find((f) => f.cost <= budget * OVER);
    expect(reached).toBeDefined();
    expect(reached!.t).toBeLessThanOrEqual(1000);
    expect(log.at(-1)!.engaged).not.toContain('springs-held');
  });

  it('a CPU-bound frame never loses visual quality: only CPU rungs engage', () => {
    const { log } = simulate(() => ({ gpu: 10, cpu: 50 }), { durationMs: 2000 });
    const engaged = log.at(-1)!.engaged;
    expect(engaged).toEqual(['springs-held']);
  });

  it('falls back to frame intervals without timer queries', () => {
    const { log, budget } = simulate(() => ({ gpu: 70, cpu: 6 }), { durationMs: 1500, gpuTimer: false });
    const reached = log.find((f) => f.cost <= budget * OVER);
    expect(reached!.t).toBeLessThanOrEqual(1000);
    expect(log.at(-1)!.engaged.every((id) => id !== 'springs-held')).toBe(true);
  });

  it('releases rungs one at a time after sustained headroom, never while the cost is high', () => {
    const { log } = simulate((t) => (t < 1500 ? { gpu: 80, cpu: 8 } : { gpu: 12, cpu: 6 }), { durationMs: 12_000 });
    const atLoad = log.find((f) => f.t >= 1400)!.engaged.length;
    expect(atLoad).toBeGreaterThan(0);
    expect(log.at(-1)!.engaged.length).toBe(0);
    // No release within the hold after the load dropped.
    const early = log.find((f) => f.t >= 1500 + HOLD_MS * 0.5)!;
    expect(early.engaged.length).toBe(atLoad);
    // One rung at a time.
    for (let i = 1; i < log.length; i++) expect(log[i - 1]!.engaged.length - log[i]!.engaged.length).toBeLessThanOrEqual(1);
  });

  it('a steady load inside the budget changes nothing', () => {
    const { log } = simulate(() => ({ gpu: 25, cpu: 8 }), { durationMs: 4000 });
    expect(log.every((f) => f.engaged.length === 0)).toBe(true);
  });

  it('a rung needed again right after its release waits twice as long (no flip-flop)', () => {
    const c = new CostController();
    c.gpuAvailable = true;
    const rungs = qualityRungs();
    const feed = (from: number, to: number, gpu: number) => {
      for (let t = from; t < to; t += 20) {
        c.pushCpu(t, 5);
        c.pushGpu(t, gpu);
      }
    };
    feed(0, 200, 40);
    const first = c.decide(200, 33.3, [], rungs);
    expect(first?.engage.length).toBeGreaterThan(0);
    const id = first!.engage[0]!;
    feed(200, 2400, 5);
    let released: string | null = null;
    for (let t = 300; t <= 2400 && !released; t += 20) released = c.decide(t, 33.3, [id], rungs)?.release ?? null;
    expect(released).toBe(id);
    feed(2400, 2700, 40);
    expect(c.decide(2700, 33.3, [], rungs)?.engage).toContain(id);
    expect(c.holdOf(id)).toBe(HOLD_MS * 2);
  });

  it('waits for enough fresh samples after a change', () => {
    const c = new CostController();
    c.pushCpu(0, 50);
    c.pushCpu(10, 50);
    expect(c.decide(20, 33.3, [], qualityRungs())).toBeNull();
    c.rearm(30);
    for (const t of [40, 80, 120, 140]) c.pushCpu(t, 50);
    // Samples before rearm + SETTLE_MS do not count: only 120 and 140.
    expect(c.measure(150)).toBeNull();
  });
});

describe('rungs and the PERF9 editor profile', () => {
  it('the pinned ladder applies the first n rungs; unknown ids are ignored; later batches register rungs', () => {
    expect(ladderRungs(2)).toEqual(['detail-650k', 'ao-skin']);
    const base = editorProfile({ mode: 'preview', finalQuality: 'high' }, 'idle', 0);
    expect(applyRungs(base, ['nope'])).toBe(base);
    registerRung({ id: 'test-rung', label: 'test', relieves: 'gpu', estimate: 0.1, apply: (p) => ({ ...p, bloomScale: 0.25 }) }, 'ao-skin');
    expect(ladderRungs(2)).toEqual(['detail-650k', 'test-rung']);
    expect(editorProfile({ mode: 'preview', finalQuality: 'high' }, 'idle', ['test-rung']).bloomScale).toBe(0.25);
  });

  it('rungs only touch uniform-level fields (no program change: glass, light allocation, casters, DOF mount)', () => {
    const base = editorProfile({ mode: 'preview', finalQuality: 'high' }, 'idle', 0);
    const all = editorProfile({ mode: 'preview', finalQuality: 'high' }, 'idle', qualityRungs().length);
    const changed = profileDiff(base, all);
    for (const key of ['transmission', 'stableLights', 'shadowCasters', 'dof', 'post', 'lights', 'shadows', 'mode'] as const) {
      expect(changed).not.toContain(key);
    }
    expect(all.stableLights).toBe(true);
  });

  it('progressive Final: Preview cost with the Final look while busy, the exact Final frame when idle', () => {
    const view = { mode: 'final' as const, finalQuality: 'high' as const };
    const idle = editorProfile(view, 'idle', 3);
    expect(idle).toMatchObject({ mode: 'final', renderScale: 2, sunShadowMap: 4096, characterDetail: 'full', shadowCaching: false });
    const busy = editorProfile(view, 'interacting', 0);
    const preview = editorProfile({ ...view, mode: 'preview' }, 'interacting', 0);
    expect(busy).toEqual({ ...preview, mode: 'final', helpers: false, lookFx: true });
    expect(editorProfile(view, 'playing', 0)).toMatchObject({ mode: 'final', lookFx: true, shadowCaching: true, subdivMaxLevel: 1 });
    expect(editorProfile(view, 'playing', 0, { ...DEFAULT_EDITOR_SETTINGS, progressiveFinal: false })).toEqual(idle);
  });

  it('battery saver: frame cap and pixel ratio 1, the target at most 30; adaptive off engages nothing', () => {
    const view = { mode: 'preview' as const, finalQuality: 'high' as const };
    const on = { ...DEFAULT_EDITOR_SETTINGS, batterySaver: 'on' as const, dprCap: 2 };
    expect(editorProfile(view, 'idle', 0, on)).toMatchObject({ frameCap: 30, dprCap: 1 });
    const auto = { ...DEFAULT_EDITOR_SETTINGS, batterySaver: 'auto' as const };
    expect(editorProfile(view, 'idle', 0, auto, 'discrete', false).frameCap).toBe(0);
    expect(editorProfile(view, 'idle', 0, auto, 'discrete', true).frameCap).toBe(30);
    expect(targetFpsOf({ ...DEFAULT_EDITOR_SETTINGS, targetFps: 60 }, false)).toBe(60);
    expect(targetFpsOf({ ...on, targetFps: 60 }, false)).toBe(30);
    const off = { ...DEFAULT_EDITOR_SETTINGS, adaptive: false };
    expect(editorProfile(view, 'idle', 5, off)).toEqual(editorProfile(view, 'idle', 0, off));
  });

  it('renders never see rungs, progressive Final or the battery saver', () => {
    const session = renderProfile(QUALITY_PRESETS.high);
    expect(session).toMatchObject({ dofMuted: false, frameCap: 0 });
    const settings = { ...DEFAULT_EDITOR_SETTINGS, batterySaver: 'on' as const, targetFps: 60 };
    for (const tier of ['idle', 'interacting', 'playing'] as const) {
      const resolved = profileFor({ mode: 'final', finalQuality: 'high', adaptive: 7, rungs: ladderRungs(7), tier, settings, onBattery: true, session });
      expect(profileDiff(resolved, session)).toEqual([]);
    }
  });
});
