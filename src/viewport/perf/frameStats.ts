// Frame-time statistics for the perf HUD and the benchmark (B18, SPEC §15). Pure: a fixed-size ring of frame times
// in milliseconds and a summary (average fps, average and 99th-percentile frame time, "1% low" fps, worst frame).

export interface FrameSummary {
  /** Frames in the window. */
  frames: number;
  /** Average frames per second over the window (1000 / mean frame time). */
  fps: number;
  avgMs: number;
  /** 99th-percentile frame time (the slowest 1% start here). */
  p99Ms: number;
  /** Frames per second of the 99th-percentile frame ("1% low"). */
  low1Fps: number;
  worstMs: number;
}

export class FrameRing {
  private readonly times: Float32Array;
  private next = 0;
  private count = 0;

  constructor(readonly size = 240) {
    this.times = new Float32Array(size);
  }

  /** Records one frame time (ms). Non-finite or negative values are ignored. */
  push(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) return;
    this.times[this.next] = ms;
    this.next = (this.next + 1) % this.size;
    this.count = Math.min(this.size, this.count + 1);
  }

  clear(): void {
    this.next = 0;
    this.count = 0;
  }

  /** The recorded frame times, oldest first. */
  values(): number[] {
    const out: number[] = [];
    const start = this.count < this.size ? 0 : this.next;
    for (let i = 0; i < this.count; i++) out.push(this.times[(start + i) % this.size] as number);
    return out;
  }

  summary(): FrameSummary {
    return summarizeFrames(this.values());
  }
}

/** Pure: the summary of a list of frame times (ms). Empty input gives zeros. */
export function summarizeFrames(times: readonly number[]): FrameSummary {
  const valid = times.filter((t) => Number.isFinite(t) && t >= 0);
  if (valid.length === 0) return { frames: 0, fps: 0, avgMs: 0, p99Ms: 0, low1Fps: 0, worstMs: 0 };
  const sorted = [...valid].sort((a, b) => a - b);
  const total = sorted.reduce((sum, t) => sum + t, 0);
  const avgMs = total / sorted.length;
  const p99Ms = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))] as number;
  const worstMs = sorted[sorted.length - 1] as number;
  return {
    frames: sorted.length,
    fps: avgMs > 0 ? 1000 / avgMs : 0,
    avgMs,
    p99Ms,
    low1Fps: p99Ms > 0 ? 1000 / p99Ms : 0,
    worstMs,
  };
}

/** PERF1: one row of a per-pass or per-system table (average ms per frame over the window). */
export interface TableRow {
  label: string;
  ms: number;
}

/**
 * PERF1: per-label milliseconds of the last `size` frames (GPU passes, CPU systems). A label missing from a frame
 * counts 0 for it, so averages are "ms per frame" and add up to the frame total.
 */
export class RollingTable {
  private readonly frames: Array<ReadonlyMap<string, number>> = [];

  constructor(readonly size = 60) {}

  /** Records one frame's per-label totals. */
  push(frame: ReadonlyMap<string, number>): void {
    this.frames.push(frame);
    if (this.frames.length > this.size) this.frames.shift();
  }

  clear(): void {
    this.frames.length = 0;
  }

  get count(): number {
    return this.frames.length;
  }

  /** Average ms per frame for every label, largest first. */
  rows(): TableRow[] {
    const sums = new Map<string, number>();
    for (const frame of this.frames) for (const [label, ms] of frame) sums.set(label, (sums.get(label) ?? 0) + ms);
    const n = Math.max(1, this.frames.length);
    return [...sums].map(([label, sum]) => ({ label, ms: sum / n })).sort((a, b) => b.ms - a.ms);
  }

  /** Average total ms per frame (sum of every label). */
  total(): number {
    return this.rows().reduce((sum, row) => sum + row.ms, 0);
  }
}
