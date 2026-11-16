// Small DSP toolkit for the procedural sounds (SPEC §24, P3): a seeded random generator, RBJ biquad filters, a
// one-pole low-pass, band-limited pulse/saw steps (polyBLEP), soft clipping, normalising and a buffer hash. Everything
// is plain JS on Float32Arrays, so the same parameters and seed give the same samples (and hash) on every run.

/** Sample rate of every rendered sound and of the export mixdown. */
export const SAMPLE_RATE = 48_000;

/** Seeded uniform random numbers (mulberry32). */
export class Rng {
  private state: number;

  constructor(seed: number) {
    this.state = (Math.floor(seed) ^ 0x6d2b79f5) >>> 0;
  }

  /** Uniform in [0, 1). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Uniform in [lo, hi). */
  range(lo: number, hi: number): number {
    return lo + (hi - lo) * this.next();
  }

  /** Uniform in [−1, 1). */
  signed(): number {
    return this.next() * 2 - 1;
  }

  /** Roughly normal (sum of three uniforms), mean 0, deviation about 1. */
  gauss(): number {
    return (this.next() + this.next() + this.next() - 1.5) * 2;
  }
}

export type BiquadType = 'lowpass' | 'highpass' | 'bandpass';

/** RBJ cookbook biquad (direct form I). The band-pass has a 0 dB peak. Coefficients can change per sample. */
export class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;

  constructor(private readonly type: BiquadType, freq: number, q: number, private readonly sampleRate = SAMPLE_RATE) {
    this.set(freq, q);
  }

  set(freq: number, q: number): void {
    const f = Math.min(Math.max(10, freq), this.sampleRate * 0.45);
    const w = (2 * Math.PI * f) / this.sampleRate;
    const cos = Math.cos(w);
    const alpha = Math.sin(w) / (2 * Math.max(0.05, q));
    const a0 = 1 + alpha;
    let b0: number;
    let b1: number;
    let b2: number;
    if (this.type === 'lowpass') {
      b0 = (1 - cos) / 2;
      b1 = 1 - cos;
      b2 = b0;
    } else if (this.type === 'highpass') {
      b0 = (1 + cos) / 2;
      b1 = -(1 + cos);
      b2 = b0;
    } else {
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
    }
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  process(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

/** One-pole low-pass (smoothing, gentle darkening). */
export class OnePole {
  private y = 0;
  private k: number;

  constructor(freq: number, private readonly sampleRate = SAMPLE_RATE) {
    this.k = 1 - Math.exp((-2 * Math.PI * freq) / sampleRate);
  }

  set(freq: number): void {
    this.k = 1 - Math.exp((-2 * Math.PI * freq) / this.sampleRate);
  }

  process(x: number): number {
    this.y += this.k * (x - this.y);
    return this.y;
  }
}

/** polyBLEP residual for a phase in [0, 1) and a phase increment `dt` (removes most aliasing of steps). */
export function polyBlep(phase: number, dt: number): number {
  if (phase < dt) {
    const x = phase / dt;
    return x + x - x * x - 1;
  }
  if (phase > 1 - dt) {
    const x = (phase - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

/** Band-limited sawtooth in [−1, 1] at `phase` (0–1). */
export function saw(phase: number, dt: number): number {
  return 2 * phase - 1 - polyBlep(phase, dt);
}

/** Band-limited pulse of duty `width` (0–1) in [−1, 1]. */
export function pulse(phase: number, dt: number, width: number): number {
  let p2 = phase + 1 - width;
  if (p2 >= 1) p2 -= 1;
  let y = phase < width ? 1 : -1;
  y += polyBlep(phase, dt);
  y -= polyBlep(p2, dt);
  return y;
}

export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

export function smoothstep(a: number, b: number, x: number): number {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

/** Soft clipping (keeps peaks round instead of harsh). */
export const softClip = (x: number): number => Math.tanh(x);

/** Scales a buffer so its peak is `peak` (silence stays silent). */
export function normalize(buffer: Float32Array, peak: number): void {
  let max = 0;
  for (let i = 0; i < buffer.length; i++) max = Math.max(max, Math.abs(buffer[i]!));
  if (max < 1e-9) return;
  const k = peak / max;
  for (let i = 0; i < buffer.length; i++) buffer[i] = buffer[i]! * k;
}

/** Short fades at both ends so a buffer never clicks. */
export function declick(buffer: Float32Array, sampleRate = SAMPLE_RATE, seconds = 0.004): void {
  const n = Math.min(Math.floor(sampleRate * seconds), Math.floor(buffer.length / 2));
  for (let i = 0; i < n; i++) {
    const g = i / n;
    buffer[i] = buffer[i]! * g;
    buffer[buffer.length - 1 - i] = buffer[buffer.length - 1 - i]! * g;
  }
}

/** FNV-1a hash of the samples quantised to 16 bits, as 8 hex digits (the determinism test, P3). */
export function hashSamples(buffer: Float32Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < buffer.length; i++) {
    const s = Math.round(Math.min(1, Math.max(-1, buffer[i]!)) * 32767) & 0xffff;
    h ^= s & 0xff;
    h = Math.imul(h, 0x01000193);
    h ^= s >>> 8;
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
