// The adaptive controller v2 (PERF9, SPEC §45.9): quality follows the measured frame cost within a second. It reads
// the CPU work of each frame and, when timer queries exist, the GPU time of each frame (PERF1's gpuTimer, results a
// few frames late, keyed by the frame's start time); without them it falls back to the interval between continuous
// frames. The cost is the median over the last WINDOW_MS (after a change: only frames that started SETTLE_MS after
// it), the bottleneck is the larger of GPU and CPU, and only rungs that relieve the bottleneck are engaged (rungs.ts),
// several at once when the cost is far over the budget (each rung's measured saving, its estimate until measured).
// Rungs come back last-engaged first after HOLD_MS of headroom, only when the predicted cost stays under the budget;
// a rung engaged again soon after its release waits twice as long next time (no flip-flop, and no permanent
// fallback like drei's PerformanceMonitor). Pure, React-free; the viewport feeds it (AdaptiveQuality.tsx).
import type { Bottleneck, QualityRung } from './rungs.ts';

/** Samples older than this are not part of the cost. */
export const WINDOW_MS = 500;
/** Frames that started this soon after a change still show the old profile (React effects, resizes). */
export const SETTLE_MS = 60;
/** CPU samples needed for a decision. */
export const MIN_SAMPLES = 3;
/** GPU samples needed while timer queries exist; after GPU_WAIT_MS without them the frame interval decides. */
export const MIN_GPU_SAMPLES = 2;
export const GPU_WAIT_MS = 400;
/** Over the budget by this factor engages rungs. */
export const OVER = 1.08;
/** Under the budget by this factor (sustained for the hold) releases one. */
export const UNDER = 0.7;
/** A release must predict a cost under this share of the budget. */
export const RELEASE_HEADROOM = 0.9;
/** Headroom time before a release, doubled when a released rung is needed again within FLAP_MS (at most MAX_HOLD_MS). */
export const HOLD_MS = 1500;
export const FLAP_MS = 5000;
export const MAX_HOLD_MS = 24_000;
/** At most this many rungs in one step. */
export const MAX_STEP = 3;
/** A rung measured to save less than this is not engaged again for this bottleneck. */
export const MIN_USEFUL = 0.02;
/** Without timer queries, a CPU share of the frame interval above this calls the frame CPU-bound. */
export const CPU_BOUND_SHARE = 0.8;

const RING = 128;

/** A fixed ring of (time, ms) samples. */
class SampleRing {
  private readonly at = new Float64Array(RING);
  private readonly ms = new Float32Array(RING);
  private next = 0;
  private count = 0;
  private readonly scratch: number[] = [];

  push(at: number, ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) return;
    this.at[this.next] = at;
    this.ms[this.next] = ms;
    this.next = (this.next + 1) % RING;
    this.count = Math.min(RING, this.count + 1);
  }

  clear(): void {
    this.count = 0;
    this.next = 0;
  }

  /** Median and count of the samples at or after `from` (NaN when none). */
  median(from: number): { ms: number; n: number } {
    const values = this.scratch;
    values.length = 0;
    for (let i = 0; i < this.count; i++) {
      const k = (this.next - 1 - i + RING) % RING;
      if ((this.at[k] as number) >= from) values.push(this.ms[k] as number);
    }
    if (values.length === 0) return { ms: Number.NaN, n: 0 };
    values.sort((a, b) => a - b);
    const mid = values.length >> 1;
    const ms = values.length % 2 === 1 ? (values[mid] as number) : ((values[mid - 1] as number) + (values[mid] as number)) / 2;
    return { ms, n: values.length };
  }
}

/** What the controller measured (HUD, settings dialog, benchmarks). */
export interface CostMeasure {
  /** The frame cost: max(CPU, GPU), or the frame interval without timer queries. */
  costMs: number;
  cpuMs: number;
  /** Median GPU ms, null without timer results. */
  gpuMs: number | null;
  bottleneck: Bottleneck;
  source: 'gpu' | 'interval';
}

export interface ControllerStep {
  /** Rung ids to engage (in order). */
  engage: string[];
  /** A rung id to release, or null. */
  release: string | null;
  measure: CostMeasure;
}

export class CostController {
  private readonly cpu = new SampleRing();
  private readonly gpu = new SampleRing();
  private readonly interval = new SampleRing();
  private changedAt = Number.NEGATIVE_INFINITY;
  private headroomSince: number | null = null;
  private readonly releasedAt = new Map<string, number>();
  private readonly hold = new Map<string, number>();
  private readonly learned = new Map<string, number>();
  private pending: { ids: readonly string[]; before: number; bottleneck: Bottleneck } | null = null;
  /** True once the viewport found timer queries (GPU samples will come). */
  gpuAvailable = false;
  /** The last measure (null until enough samples). */
  last: CostMeasure | null = null;

  /** CPU work of a frame that started at `at` (ms). */
  pushCpu(at: number, ms: number): void {
    this.cpu.push(at, ms);
  }

  /** GPU time of the frame that started at `at` (arrives a few frames later). */
  pushGpu(at: number, ms: number): void {
    this.gpu.push(at, ms);
  }

  /** The interval since the previous continuous frame, for the frame that started at `at`. */
  pushInterval(at: number, ms: number): void {
    this.interval.push(at, ms);
  }

  /** Forgets the samples (tier change, loading screen, mode change): the next decision waits for fresh frames. */
  rearm(now: number): void {
    this.changedAt = now;
    this.headroomSince = null;
    this.pending = null;
    this.cpu.clear();
    this.gpu.clear();
    this.interval.clear();
  }

  /** Forgets what was learned too (a new document). */
  reset(now: number): void {
    this.rearm(now);
    this.releasedAt.clear();
    this.hold.clear();
    this.learned.clear();
    this.last = null;
  }

  /** The saving a rung is expected to give (measured, else its estimate). */
  saving(rung: QualityRung): number {
    return Math.max(0, Math.min(0.9, this.learned.get(rung.id) ?? rung.estimate));
  }

  /** The current headroom hold of a rung (tests). */
  holdOf(id: string): number {
    return this.hold.get(id) ?? HOLD_MS;
  }

  /** The cost over the window, or null while there are not enough samples. */
  measure(now: number): CostMeasure | null {
    const from = Math.max(this.changedAt + SETTLE_MS, now - WINDOW_MS);
    const cpu = this.cpu.median(from);
    if (cpu.n < MIN_SAMPLES) return null;
    const gpu = this.gpu.median(from);
    let gpuMs: number | null = gpu.n >= MIN_GPU_SAMPLES ? gpu.ms : null;
    if (this.gpuAvailable && gpuMs === null && now - from < GPU_WAIT_MS) return null;
    if (gpuMs !== null) {
      const bottleneck: Bottleneck = gpuMs >= cpu.ms ? 'gpu' : 'cpu';
      return { costMs: Math.max(gpuMs, cpu.ms), cpuMs: cpu.ms, gpuMs, bottleneck, source: 'gpu' };
    }
    gpuMs = null;
    const interval = this.interval.median(from);
    const costMs = interval.n >= MIN_SAMPLES ? Math.max(interval.ms, cpu.ms) : cpu.ms;
    const bottleneck: Bottleneck = cpu.ms >= CPU_BOUND_SHARE * costMs ? 'cpu' : 'gpu';
    return { costMs, cpuMs: cpu.ms, gpuMs, bottleneck, source: 'interval' };
  }

  /**
   * One decision at `now` for a frame budget of `budgetMs` (1000 / target fps). `engaged` is the store's engaged ids
   * in engagement order; `rungs` the registry. Null: nothing to change.
   */
  decide(now: number, budgetMs: number, engaged: readonly string[], rungs: readonly QualityRung[]): ControllerStep | null {
    const m = this.measure(now);
    if (!m) return null;
    this.last = m;
    this.learn(m, rungs);
    const over = m.costMs > budgetMs * OVER;
    const engage = over ? this.pick(m, budgetMs, engaged, rungs) : [];
    if (engage.length > 0) {
      this.headroomSince = null;
      for (const id of engage) {
        const released = this.releasedAt.get(id);
        if (released !== undefined && now - released < FLAP_MS) this.hold.set(id, Math.min(MAX_HOLD_MS, this.holdOf(id) * 2));
      }
      this.pending = { ids: engage, before: m.costMs, bottleneck: m.bottleneck };
      this.changedAt = now;
      return { engage, release: null, measure: m };
    }
    // Over the budget with nothing left for the bottleneck: the other resource's rungs may still come back.
    const release = this.releasable(m, budgetMs, engaged, rungs);
    if (!release) {
      this.headroomSince = null;
      return null;
    }
    this.headroomSince ??= now;
    if (now - this.headroomSince < this.holdOf(release)) return null;
    this.headroomSince = null;
    this.releasedAt.set(release, now);
    this.changedAt = now;
    return { engage: [], release, measure: m };
  }

  /** After a step: what the engaged rungs saved (shared equally), blended into what was learned. */
  private learn(m: CostMeasure, rungs: readonly QualityRung[]): void {
    const pending = this.pending;
    if (!pending) return;
    this.pending = null;
    const saved = Math.max(0, 1 - m.costMs / Math.max(1e-6, pending.before));
    const share = 1 - (1 - saved) ** (1 / pending.ids.length);
    for (const id of pending.ids) {
      const rung = rungs.find((r) => r.id === id);
      if (!rung) continue;
      const before = this.learned.get(id);
      this.learned.set(id, before === undefined ? share : before * 0.5 + share * 0.5);
    }
  }

  /** The rungs to engage now: the bottleneck's next useful rungs until the predicted cost fits the budget. */
  private pick(m: CostMeasure, budgetMs: number, engaged: readonly string[], rungs: readonly QualityRung[]): string[] {
    const out: string[] = [];
    let predicted = m.costMs;
    for (const rung of rungs) {
      if (rung.relieves !== m.bottleneck || engaged.includes(rung.id)) continue;
      const saving = this.saving(rung);
      if (saving < MIN_USEFUL) continue;
      out.push(rung.id);
      predicted *= 1 - saving;
      if (predicted <= budgetMs || out.length >= MAX_STEP) break;
    }
    return out;
  }

  /** The last-engaged rung whose resource has headroom and whose release keeps the frame in the budget. */
  private releasable(m: CostMeasure, budgetMs: number, engaged: readonly string[], rungs: readonly QualityRung[]): string | null {
    for (let i = engaged.length - 1; i >= 0; i--) {
      const id = engaged[i] as string;
      const rung = rungs.find((r) => r.id === id);
      if (!rung) return id; // unregistered: nothing to keep it for
      const own = rung.relieves === 'cpu' ? m.cpuMs : (m.gpuMs ?? m.costMs);
      if (own >= budgetMs * UNDER) continue;
      const predicted = own / (1 - this.saving(rung));
      if (predicted < budgetMs * RELEASE_HEADROOM) return id;
    }
    return null;
  }
}

/** The viewport's controller (AdaptiveQuality.tsx feeds it; the HUD and the settings dialog read `last`). */
export const costController = new CostController();
