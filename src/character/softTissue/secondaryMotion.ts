// Secondary motion (FLESH1, SPEC §39.2): each soft region lags behind its anchor and settles, like flesh after a jump
// landing. The offset (flesh − anchor) is a damped oscillator driven by the anchor's acceleration, so steady motion
// (walking at constant speed) leaves no lag and only changes of speed shake the flesh:
//   e'' + 2ζω e' + ω² e = −a(t)
// It is integrated over a fixed window (the last 0.6 s) of anchor samples on an absolute 30 Hz grid, starting at rest;
// the value between grid points is interpolated from its neighbours. The anchors are sampled from the deterministic
// pose sampler, so the result is a pure function of the scene time: scrubbing and rendering match. Pure: no three.js.
// PERF7 (SPEC §45.7): the window reads the character's shared pose ring and is a dot product with precomputed weights.
import type { BodyParams, Sex } from '../body/params.ts';
import { GRID_RATE, type GridChannel, PoseRing } from '../springs/poseRing.ts';
import { applyWeights, SPRING_SUBSTEPS, springWeights } from '../springs/weights.ts';
import { REGION_COUNT, regionFamily, type RegionFamily, SOFT_REGIONS } from './regions.ts';

export type Vec3 = [number, number, number];

/** Grid rate of the anchor samples (Hz) and the filter window (s). */
export const SAMPLE_RATE = GRID_RATE;
export const WINDOW_S = 0.6;
const STEPS = Math.round(WINDOW_S * SAMPLE_RATE);
const SUBSTEPS = SPRING_SUBSTEPS;
/** Offsets never exceed this (m), whatever the motion. */
export const MAX_OFFSET = 0.03;

/** Per-character "Soft-tissue motion" amount (0–1) when the document has none: subtle. */
export const DEFAULT_SOFT_AMOUNT = 0.35;

export interface RegionDynamics {
  /** Natural frequency (Hz). */
  freq: number;
  /** Damping ratio (ζω ≥ 9.5 /s settles within 0.5 s). */
  damping: number;
  /** Base gain at a neutral body and the default amount. */
  gain: number;
}

export const REGION_DYNAMICS: Record<RegionFamily, RegionDynamics> = {
  belly: { freq: 4, damping: 0.42, gain: 0.9 },
  glute: { freq: 4.2, damping: 0.38, gain: 1 },
  chest: { freq: 3.8, damping: 0.4, gain: 0.8 },
  thigh: { freq: 5.5, damping: 0.45, gain: 0.55 },
  upperarm: { freq: 5.5, damping: 0.45, gain: 0.5 },
  cheeks: { freq: 7, damping: 0.5, gain: 0.25 },
};

const clampUnit = (v: number | undefined): number => Math.min(1, Math.max(-1, Number.isFinite(v) ? (v as number) : 0));

/**
 * Strength of every region for a body (SOFT_REGIONS order): more with weight, tighter with muscle; glute Firmness
 * (BODY2) scales the glutes; male chests move less. `amount` is the per-character Soft-tissue motion (0–1).
 */
export function regionGains(body: Partial<BodyParams>, sex: Sex, amount: number): Float32Array {
  const fat = Math.min(2.2, Math.max(0.25, 1 + 0.9 * clampUnit(body.weight) - 0.55 * clampUnit(body.muscle)));
  const a = Math.min(1, Math.max(0, Number.isFinite(amount) ? amount : DEFAULT_SOFT_AMOUNT)) / DEFAULT_SOFT_AMOUNT;
  const out = new Float32Array(REGION_COUNT);
  SOFT_REGIONS.forEach((region, i) => {
    const family = regionFamily(region);
    let g = REGION_DYNAMICS[family].gain * fat * a;
    if (family === 'glute') g *= 1 - 0.6 * clampUnit(body.gluteFirmness);
    if (family === 'chest' && sex === 'male') g *= 0.45;
    out[i] = g;
  });
  return out;
}

/** How deep soft areas may compress for a body (contact dents): softer with weight, firmer with muscle. */
export function dentScale(body: Partial<BodyParams>): number {
  return Math.min(1.6, Math.max(0.5, 1 + 0.5 * clampUnit(body.weight) - 0.35 * clampUnit(body.muscle)));
}

/**
 * Offset (flesh − anchor) at the last sample of `samples` (one axis, oldest first, spaced `h` seconds), starting at
 * rest at the first sample. The acceleration of interval i is the second difference around its start.
 */
export function springOffset1(samples: ArrayLike<number>, h: number, dyn: Pick<RegionDynamics, 'freq' | 'damping'>): number {
  const w = 2 * Math.PI * dyn.freq;
  const c = 2 * dyn.damping * w;
  const k = w * w;
  const dt = h / SUBSTEPS;
  let e = 0;
  let v = 0;
  for (let i = 0; i + 1 < samples.length; i++) {
    const a = i === 0 ? 0 : (samples[i + 1]! - 2 * samples[i]! + samples[i - 1]!) / (h * h);
    for (let s = 0; s < SUBSTEPS; s++) {
      v += (-k * e - c * v - a) * dt;
      e += v * dt;
    }
  }
  return e;
}

/** springOffset1 on three axes, clamped to MAX_OFFSET × gain (length). */
export function springOffset(samples: readonly Vec3[], h: number, dyn: Pick<RegionDynamics, 'freq' | 'damping'>, gain = 1): Vec3 {
  const axis = (i: 0 | 1 | 2): number => springOffset1(samples.map((s) => s[i]), h, dyn) * gain;
  const out: Vec3 = [axis(0), axis(1), axis(2)];
  const len = Math.hypot(out[0], out[1], out[2]);
  const max = MAX_OFFSET * Math.max(1, gain);
  if (len > max) for (let i = 0; i < 3; i++) out[i]! *= max / len;
  return out;
}

/** Writes the anchor point of every region at scene time t (3 floats per region, any fixed space). */
export type AnchorSampler = (t: number, out: Float32Array) => void;

/** PERF7: grid points kept around the current one besides the window (interpolation and small steps back). */
export const GRID_KEEP = 2;

/** The grid index at or before scene time t. */
export function gridIndex(t: number): number {
  const time = Math.max(0, Number.isFinite(t) ? t : 0);
  return Math.floor(time * SAMPLE_RATE + 1e-6);
}

/** PERF7: grid steps a FLESH1 window spans (it reads STEPS + 1 samples). */
export const SOFT_WINDOW_STEPS = STEPS;

interface OwnRing {
  ring: PoseRing;
  key: string;
  serial: number;
  sample: AnchorSampler | null;
}

/**
 * Per-character cache of grid offsets over anchor samples. PERF7 (SPEC §45.7): the samples come from the character's
 * shared pose ring (offsetsFrom; HAIR1 reads the same poses) and the window is a dot product with precomputed weights
 * (springs/weights.ts). Playback only samples the new grid points; a jump re-samples one window (with a frame budget:
 * over a few frames, newest first, while the last offsets hold). offsetsAt is the self-contained form (its own ring).
 */
export class SecondaryMotion {
  private readonly offsets = new Map<number, Float32Array>();
  private readonly pool: Float32Array[] = [];
  private readonly window: Float32Array[] = [];
  private epoch = -1;
  private gains: Float32Array = new Float32Array(REGION_COUNT).fill(1);
  private readonly dyn = SOFT_REGIONS.map((r) => REGION_DYNAMICS[regionFamily(r)]);
  private readonly weights = this.dyn.map((d) => springWeights(STEPS + 1, 1 / SAMPLE_RATE, d));
  private own: OwnRing | null = null;
  private readonly ownPoser = (t: number, channels: readonly Float32Array[]): void => this.own?.sample?.(t, channels[0]!);

  /** Self-contained form (offsetsAt) only: drops every sample when `key` differs from the last one. */
  invalidate(key: string): void {
    const own = this.ownRing();
    if (key === own.key) return;
    own.key = key;
    own.ring.invalidate(++own.serial, 0, 0);
  }

  /** Region gains (regionGains); clears the cached offsets (the samples stay valid). */
  setGains(gains: Float32Array): void {
    if (gains.every((g, i) => g === this.gains[i])) return;
    this.gains = gains;
    this.clearOffsets();
  }

  /** Offsets at scene time t (3 floats per region, in the sampler's space) into `out`, sampling what it needs. */
  offsetsAt(t: number, sample: AnchorSampler, out: Float32Array): Float32Array {
    const own = this.ownRing();
    own.sample = sample;
    own.ring.beginFrame(this.ownPoser);
    this.offsetsFrom(t, own.ring.channel(0), out);
    const n = gridIndex(t);
    own.ring.prune(n - STEPS - GRID_KEEP, n + GRID_KEEP);
    return out;
  }

  /**
   * PERF7: offsets at scene time t from a ring channel into `out`. False (and `out` untouched: the last offsets hold)
   * when the channel ran out of its frame budget before the window was complete.
   */
  offsetsFrom(t: number, grid: GridChannel, out: Float32Array): boolean {
    if (grid.epoch !== this.epoch) {
      this.epoch = grid.epoch;
      this.clearOffsets();
    }
    const time = Math.max(0, Number.isFinite(t) ? t : 0);
    const n = Math.floor(time * SAMPLE_RATE + 1e-6);
    const f = time * SAMPLE_RATE - n;
    const between = f > 1e-6;
    // Newest first: with a budget the samples nearest the playhead come in first.
    const b = between ? this.gridOffsets(n + 1, grid) : null;
    const a = this.gridOffsets(n, grid);
    this.prune(n);
    if (!a || (between && !b)) return false;
    const to = b ?? a;
    for (let i = 0; i < out.length; i++) out[i] = a[i]! + (to[i]! - a[i]!) * f;
    return true;
  }

  private ownRing(): OwnRing {
    if (!this.own) {
      const ring = new PoseRing();
      ring.configure([REGION_COUNT * 3]);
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
      if (s) window[j] = s;
      else complete = false;
    }
    if (!complete) return null;
    const out = this.pool.pop() ?? new Float32Array(REGION_COUNT * 3);
    for (let r = 0; r < REGION_COUNT; r++) {
      const weights = this.weights[r]!;
      const gain = this.gains[r] ?? 1;
      for (let c = 0; c < 3; c++) out[r * 3 + c] = applyWeights(weights, window, r * 3 + c) * gain;
      const len = Math.hypot(out[r * 3]!, out[r * 3 + 1]!, out[r * 3 + 2]!);
      const max = MAX_OFFSET * Math.max(1, gain);
      if (len > max) for (let c = 0; c < 3; c++) out[r * 3 + c]! *= max / len;
    }
    this.offsets.set(n, out);
    return out;
  }

  private clearOffsets(): void {
    for (const o of this.offsets.values()) this.pool.push(o);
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
