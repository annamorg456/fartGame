// Intensity curves of a timed fart (P6, SPEC §22.6): how the emission rate changes over the duration. Spawn times come
// from the inverse of the curve's cumulative rate (deterministic per particle index): steady (uniform), build-up
// (weak → strong), fade-out (strong → weak) and sputter (a seeded pulse train at `rate` Hz). Every spawn schedule is
// monotonic in the index, so the alive range of particles at a time is a contiguous index range. Pure.
import { hash01 } from './hash.ts';

export const INTENSITY_CURVES = ['steady', 'buildUp', 'fadeOut', 'sputter'] as const;
export type IntensityCurve = (typeof INTENSITY_CURVES)[number];
export const CURVE_LABELS: Readonly<Record<IntensityCurve, string>> = {
  steady: 'Steady', buildUp: 'Build-up', fadeOut: 'Fade-out', sputter: 'Sputter',
};

/** A non-steady emission curve (steady emission has none). `rate`: sputter pulses per second. */
export interface EmissionCurve {
  kind: Exclude<IntensityCurve, 'steady'>;
  rate: number;
}

export const SPUTTER_RATE_RANGE = [0.5, 12] as const;
export const DEFAULT_SPUTTER_RATE = 4;
/** Sputter: a pulse lasts this share of its period; its center wanders by up to ±JITTER of the period. */
const PULSE_WIDTH = 0.35;
const PULSE_JITTER = 0.25;
/** Build-up and fade-out: the rate goes from LOW to 2 − LOW (mean 1). */
const LOW = 0.2;

const clamp01 = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x);

interface Pulse {
  /** Start and end, normalized time. */
  a: number;
  b: number;
  /** Cumulative weight before it and its own weight (normalized, sum 1). */
  before: number;
  weight: number;
}

const pulseCache = new Map<string, Pulse[]>();

/** The sputter pulses over a duration (seeded; cached, the list is small). */
export function sputterPulses(rate: number, duration: number, seed: number): Pulse[] {
  const n = Math.max(1, Math.min(200, Math.round(Math.max(SPUTTER_RATE_RANGE[0], rate) * Math.max(0.05, duration))));
  const key = `${n}:${seed}`;
  const hit = pulseCache.get(key);
  if (hit) return hit;
  const raw = Array.from({ length: n }, (_, k) => {
    const c = (k + 0.5 + PULSE_JITTER * (2 * hash01(seed, k, 41) - 1)) / n;
    const w = PULSE_WIDTH / n;
    return { a: c - w / 2, b: c + w / 2, strength: 0.5 + hash01(seed, k, 42) };
  });
  const total = raw.reduce((s, p) => s + p.strength, 0);
  let before = 0;
  const pulses = raw.map((p) => {
    const weight = p.strength / total;
    const out = { a: p.a, b: p.b, before, weight };
    before += weight;
    return out;
  });
  if (pulseCache.size > 256) pulseCache.clear();
  pulseCache.set(key, pulses);
  return pulses;
}

/** Normalized time (0–1) by which a share `u` (0–1) of the particles has spawned: the inverse cumulative rate. */
export function curveTime(curve: EmissionCurve | undefined, u: number, duration: number, seed: number): number {
  const x = clamp01(u);
  if (!curve) return x;
  const k = 2 - 2 * LOW;
  if (curve.kind === 'buildUp') {
    // rate(x) = LOW + k·x, CDF = LOW·x + k/2·x²
    return clamp01((-LOW + Math.sqrt(LOW * LOW + 2 * k * x)) / k);
  }
  if (curve.kind === 'fadeOut') {
    // rate(x) = (2 − LOW) − k·x, CDF = (2 − LOW)·x − k/2·x²
    const hi = 2 - LOW;
    return clamp01((hi - Math.sqrt(Math.max(0, hi * hi - 2 * k * x))) / k);
  }
  const pulses = sputterPulses(curve.rate, duration, seed);
  let lo = 0;
  let hiIdx = pulses.length - 1;
  while (lo < hiIdx) {
    const mid = (lo + hiIdx + 1) >> 1;
    if ((pulses[mid]?.before ?? 1) <= x) lo = mid;
    else hiIdx = mid - 1;
  }
  const p = pulses[lo];
  if (!p) return x;
  const f = p.weight > 0 ? clamp01((x - p.before) / p.weight) : 0;
  return p.a + (p.b - p.a) * f;
}

/** The share of the particles spawned by normalized time x (the cumulative rate; inverse of `curveTime`). */
export function curveShare(curve: EmissionCurve | undefined, x: number, duration: number, seed: number): number {
  const t = clamp01(x);
  if (!curve) return t;
  const k = 2 - 2 * LOW;
  if (curve.kind === 'buildUp') return LOW * t + (k / 2) * t * t;
  if (curve.kind === 'fadeOut') return (2 - LOW) * t - (k / 2) * t * t;
  let share = 0;
  for (const p of sputterPulses(curve.rate, duration, seed)) {
    if (t >= p.b) share = p.before + p.weight;
    else if (t > p.a) return p.before + p.weight * ((t - p.a) / (p.b - p.a));
    else return share;
  }
  return share;
}

/** Relative emission rate at normalized time x (1 = the mean; the sound's sputter and the UI preview). */
export function curveRate(curve: EmissionCurve | undefined, x: number, duration: number, seed: number): number {
  if (!curve) return x >= 0 && x <= 1 ? 1 : 0;
  const t = clamp01(x);
  if (curve.kind === 'buildUp') return LOW + (2 - 2 * LOW) * t;
  if (curve.kind === 'fadeOut') return 2 - LOW - (2 - 2 * LOW) * t;
  for (const p of sputterPulses(curve.rate, duration, seed)) {
    if (t >= p.a && t <= p.b) return p.weight / (p.b - p.a);
  }
  return 0;
}
