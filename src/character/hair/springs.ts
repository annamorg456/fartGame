// Spring motion of the hair chains (HAIR1, SPEC §42): FLESH1's windowed damped-spring filter (secondaryMotion.ts)
// over each chain node's rigid trajectory. Each node lags behind where the head carries it and settles:
//   e'' + 2ζω e' + ω² e = −a(t)
// integrated over the last second of node samples on the absolute 30 Hz grid, starting at rest, so the result is a
// pure function of the scene time (scrubbing and rendering match). Nodes further down a strand run slower and lag
// more. PERF7 (SPEC §45.7): the samples come from the character's shared pose ring (FLESH1 reads the same poses, so
// each grid time is posed once) and the window is a dot product with precomputed weights (springs/weights.ts).
// Pure: no three.js.
import { GRID_KEEP, SAMPLE_RATE, springOffset1 } from '../softTissue/secondaryMotion.ts';
import { type GridChannel, PoseRing } from '../springs/poseRing.ts';
import { applyWeights, springWeights } from '../springs/weights.ts';

export const HAIR_SAMPLE_RATE = SAMPLE_RATE;
export const HAIR_WINDOW_S = 1;
const STEPS = Math.round(HAIR_WINDOW_S * HAIR_SAMPLE_RATE);
/** PERF7: grid steps a HAIR1 window spans (it reads STEPS + 1 samples; the widest spring window). */
export const HAIR_WINDOW_STEPS = STEPS;

export interface SpringDyn {
  /** Natural frequency (Hz). */
  freq: number;
  /** Damping ratio. */
  damping: number;
  /** Response gain (0 = rigid). */
  gain: number;
  /** Largest offset (m, length). */
  max: number;
}

/** Offset (node − rigid) at the end of one axis' samples (oldest first, spaced 1 / rate), starting at rest. */
export function hairSpringOffset(samples: ArrayLike<number>, dyn: Pick<SpringDyn, 'freq' | 'damping'>): number {
  return springOffset1(samples, 1 / HAIR_SAMPLE_RATE, dyn);
}

/** Fills the node positions (3 floats per node, any fixed space) of the pose at scene time `t`. */
export type NodeSampler = (t: number, out: Float32Array) => void;

interface OwnRing {
  ring: PoseRing;
  key: string;
  serial: number;
  sample: NodeSampler | null;
}

/**
 * Per-character cache of grid offsets over node samples, like FLESH1's SecondaryMotion. `configure` sets the nodes'
 * dynamics (a new style). offsetsFrom reads a ring channel; offsetsAt is the self-contained form (its own ring).
 */
export class HairSprings {
  private readonly offsets = new Map<number, Float32Array>();
  private readonly pool: Float32Array[] = [];
  private readonly window: Float32Array[] = [];
  private epoch = -1;
  private dyn: SpringDyn[] = [];
  private weights: Float64Array[] = [];
  private own: OwnRing | null = null;
  private readonly ownPoser = (t: number, channels: readonly Float32Array[]): void => this.own?.sample?.(t, channels[0]!);

  get nodeCount(): number {
    return this.dyn.length;
  }

  configure(dyn: readonly SpringDyn[]): void {
    const sameCount = dyn.length === this.dyn.length;
    this.dyn = dyn.map((d) => ({ ...d }));
    this.weights = this.dyn.map((d) => springWeights(STEPS + 1, 1 / HAIR_SAMPLE_RATE, d));
    if (!sameCount) {
      this.pool.length = 0;
      if (this.own) this.own.ring.configure([this.dyn.length * 3]);
    }
    this.clearOffsets();
  }

  /** New gains (the Hair motion amount); the samples stay valid. */
  setGains(gains: readonly number[]): void {
    let changed = false;
    this.dyn.forEach((d, i) => {
      const g = gains[i] ?? d.gain;
      if (g !== d.gain) {
        d.gain = g;
        changed = true;
      }
    });
    if (changed) this.clearOffsets();
  }

  /** Self-contained form (offsetsAt) only: drops every sample when `key` differs from the last one. */
  invalidate(key: string): void {
    const own = this.ownRing();
    if (key === own.key) return;
    own.key = key;
    own.ring.invalidate(++own.serial, 0, 0);
  }

  /** Grid index of a scene time when it lies on the grid (within 1 µs), else null. */
  static gridIndex(t: number): number | null {
    const x = t * HAIR_SAMPLE_RATE;
    const n = Math.round(x);
    return Math.abs(x - n) < 1e-4 ? n : null;
  }

  /** Offsets at scene time t (3 floats per node) into `out`, sampling what it needs. */
  offsetsAt(t: number, sample: NodeSampler, out: Float32Array): Float32Array {
    if (!this.dyn.length) return out.fill(0);
    const own = this.ownRing();
    own.sample = sample;
    own.ring.beginFrame(this.ownPoser);
    this.offsetsFrom(t, own.ring.channel(0), out);
    const n = Math.floor(Math.max(0, Number.isFinite(t) ? t : 0) * HAIR_SAMPLE_RATE + 1e-6);
    own.ring.prune(n - STEPS - GRID_KEEP, n + GRID_KEEP);
    return out;
  }

  /**
   * PERF7: offsets at scene time t from a ring channel (3 floats per node) into `out`. False (and `out` untouched: the
   * last offsets hold) when the channel ran out of its frame budget before the window was complete.
   */
  offsetsFrom(t: number, grid: GridChannel, out: Float32Array): boolean {
    if (!this.dyn.length) {
      out.fill(0);
      return true;
    }
    if (grid.epoch !== this.epoch) {
      this.epoch = grid.epoch;
      this.clearOffsets();
    }
    const time = Math.max(0, Number.isFinite(t) ? t : 0);
    const n = Math.floor(time * HAIR_SAMPLE_RATE + 1e-6);
    const f = time * HAIR_SAMPLE_RATE - n;
    const between = f > 1e-6;
    // Newest first: with a budget the samples nearest the playhead come in first.
    const b = between ? this.gridOffsets(n + 1, grid) : null;
    const a = this.gridOffsets(n, grid);
    this.prune(n);
    if (!a || (between && !b)) return false;
    const to = b ?? a;
    for (let i = 0; i < out.length; i++) out[i] = (a[i] ?? 0) + ((to[i] ?? 0) - (a[i] ?? 0)) * f;
    return true;
  }

  private ownRing(): OwnRing {
    if (!this.own) {
      const ring = new PoseRing();
      ring.configure([this.dyn.length * 3]);
      this.own = { ring, key: '', serial: 0, sample: null };
    }
    return this.own;
  }

  private gridOffsets(n: number, grid: GridChannel): Float32Array | null {
    const cached = this.offsets.get(n);
    if (cached) return cached;
    const window = this.window;
    let complete = true;
    // Before the scene starts the pose is the pose at 0: the ring clamps those indices to 0 (one evaluation).
    for (let j = STEPS; j >= 0; j--) {
      const s = grid.at(n - STEPS + j);
      if (s && s.length >= this.dyn.length * 3) window[j] = s;
      else complete = false;
    }
    if (!complete) return null;
    const out = this.pool.pop() ?? new Float32Array(this.dyn.length * 3);
    out.fill(0);
    for (let node = 0; node < this.dyn.length; node++) {
      const dyn = this.dyn[node]!;
      if (dyn.gain <= 0) continue;
      const weights = this.weights[node]!;
      for (let c = 0; c < 3; c++) out[node * 3 + c] = applyWeights(weights, window, node * 3 + c) * dyn.gain;
      const len = Math.hypot(out[node * 3]!, out[node * 3 + 1]!, out[node * 3 + 2]!);
      if (len > dyn.max && len > 0) for (let c = 0; c < 3; c++) out[node * 3 + c]! *= dyn.max / len;
    }
    this.offsets.set(n, out);
    return out;
  }

  private clearOffsets(): void {
    for (const o of this.offsets.values()) if (o.length === this.dyn.length * 3) this.pool.push(o);
    this.offsets.clear();
  }

  private prune(n: number): void {
    for (const [k, o] of this.offsets) {
      if (k >= n - GRID_KEEP && k <= n + GRID_KEEP) continue;
      this.offsets.delete(k);
      this.pool.push(o);
    }
  }
}
