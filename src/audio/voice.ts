// Mouth mapping of voice lines (SPEC §31.3, V1). Computed once over a line's stored envelope (100 Hz RMS), then sampled
// statelessly at any time t:
//   1. noise gate: windows under `gateDb` (dBFS) close the mouth;
//   2. loudness → openness: the level relative to the line's speaking level (its 90th percentile above the gate)
//      over a 24 dB range, times `sensitivity`;
//   3. one-pole smoothing, attack 15 ms and release 80 ms by default (no jitter, quick closing in pauses);
//   4. `maxOpen` scales the result; tiny values snap to 0 so silences stay closed.
// Peaks of the curve drive the head nods (talk.ts). Pure.
import { ENVELOPE_RATE } from './envelope.ts';

export interface TalkSettings {
  /** Noise gate, dBFS (−70 to −10): quieter windows close the mouth. */
  gateDb: number;
  /** One-pole smoothing time constants, milliseconds. */
  attackMs: number;
  releaseMs: number;
  /** How far normal speech opens the mouth (0.25–4). */
  sensitivity: number;
  /** Widest opening (0–1 of the `mouth_open` morph). */
  maxOpen: number;
  /** Head nods and tilts on loud syllables (0 = none, 1 = lively). */
  nods: number;
  /** Plays a talking-gesture clip on the upper layer for the line ("gesture while talking"). */
  gesture: boolean;
}

export const DEFAULT_TALK: Readonly<TalkSettings> = {
  gateDb: -45, attackMs: 15, releaseMs: 80, sensitivity: 1, maxOpen: 0.85, nods: 0.5, gesture: false,
};

export const TALK_RANGES = {
  gateDb: [-70, -10], attackMs: [5, 100], releaseMs: [20, 400], sensitivity: [0.25, 4], maxOpen: [0, 1], nods: [0, 1],
} as const satisfies Record<Exclude<keyof TalkSettings, 'gesture'>, readonly [number, number]>;

/** dB range from the speaking level down to a closed mouth. */
const RANGE_DB = 24;
/** Openness under this snaps to 0. */
const CLOSED = 0.02;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** Settings with every value in range (missing ones from the defaults). */
export function cleanTalk(talk: Partial<TalkSettings> | undefined): TalkSettings {
  const out = { ...DEFAULT_TALK, gesture: talk?.gesture === true };
  for (const key of Object.keys(TALK_RANGES) as Array<keyof typeof TALK_RANGES>) {
    const [lo, hi] = TALK_RANGES[key];
    out[key] = Math.round(clamp(num(talk?.[key], DEFAULT_TALK[key]), lo, hi) * 1000) / 1000;
  }
  return out;
}

const toDb = (rms: number): number => 20 * Math.log10(Math.max(rms, 1e-9));

/** The line's speaking level: the 90th percentile of the windows above the gate (the loudest window when few). */
export function speakingLevel(env: Float32Array, gateDb: number): number {
  const gate = 10 ** (gateDb / 20);
  const voiced: number[] = [];
  for (const v of env) if (v >= gate) voiced.push(v);
  if (voiced.length === 0) return 0;
  voiced.sort((a, b) => a - b);
  return voiced[Math.min(voiced.length - 1, Math.floor(voiced.length * 0.9))]!;
}

/** Mouth openness per envelope window (0–maxOpen), same length and rate as `env`. */
export function mouthCurve(env: Float32Array, talk: TalkSettings, rate = ENVELOPE_RATE): Float32Array {
  const out = new Float32Array(env.length);
  const ref = speakingLevel(env, talk.gateDb);
  if (ref <= 0) return out;
  const refDb = toDb(ref);
  const dt = 1 / rate;
  const attack = 1 - Math.exp(-dt / Math.max(1e-3, talk.attackMs / 1000));
  const release = 1 - Math.exp(-dt / Math.max(1e-3, talk.releaseMs / 1000));
  let y = 0;
  for (let i = 0; i < env.length; i++) {
    const db = toDb(env[i]!);
    const target = db < talk.gateDb ? 0 : clamp((1 + (db - refDb) / RANGE_DB) * talk.sensitivity, 0, 1);
    y += (target > y ? attack : release) * (target - y);
    out[i] = y < CLOSED ? 0 : y * talk.maxOpen;
  }
  return out;
}

/** The curve at `local` seconds of the source (linear between windows; 0 outside). */
export function curveAt(curve: Float32Array, local: number, rate = ENVELOPE_RATE): number {
  if (!(local >= 0) || curve.length === 0) return 0;
  const x = local * rate;
  const i = Math.floor(x);
  if (i >= curve.length) return 0;
  const a = curve[i]!;
  const b = i + 1 < curve.length ? curve[i + 1]! : 0;
  return a + (b - a) * (x - i);
}

export interface TalkPeak {
  /** Seconds into the source. */
  t: number;
  /** Openness at the peak (0–1 before maxOpen). */
  v: number;
}

/**
 * Loud syllables: local maxima of the curve over `threshold` (relative to the curve's top), at least `minGap` seconds
 * apart (the louder one wins).
 */
export function talkPeaks(curve: Float32Array, rate = ENVELOPE_RATE, o: { threshold?: number; minGap?: number } = {}): TalkPeak[] {
  let top = 0;
  for (const v of curve) top = Math.max(top, v);
  if (top <= 0) return [];
  const threshold = (o.threshold ?? 0.45) * top;
  const gap = Math.max(1, Math.round((o.minGap ?? 0.32) * rate));
  const peaks: Array<{ i: number; v: number }> = [];
  for (let i = 1; i < curve.length - 1; i++) {
    const v = curve[i]!;
    if (v < threshold || v < curve[i - 1]! || v < curve[i + 1]!) continue;
    if (v === curve[i - 1]) continue;
    const last = peaks[peaks.length - 1];
    if (last && i - last.i < gap) {
      if (v > last.v) peaks[peaks.length - 1] = { i, v };
      continue;
    }
    peaks.push({ i, v });
  }
  return peaks.map((p) => ({ t: p.i / rate, v: p.v / top }));
}
