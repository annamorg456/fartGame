// Procedural fart synth (SPEC §24, P3; zero licensing). A band-limited pulse/saw buzz at f0 (40–180 Hz) with a seeded
// random-walk pitch wobble, gated by a sputter LFO whose cycles vary in length, depth and duty; plus band-passed noise
// bursts (wetness), a sub-octave and low noise (rumble), a breathy hiss (tone < 1) and an optional narrow-band squeak
// glide at the end. Rendered sample by sample in plain JS: the same parameters and seed always give the same buffer.
// SND1 (§24.2) adds optional controls (bend, speed, wobble, flap rate, attack, tail, muffle, room): absent = the P3
// behaviour, so old clips render bit-identically.
import { Biquad, clamp01, declick, normalize, OnePole, pulse, Rng, SAMPLE_RATE, saw, smoothstep, softClip } from './dsp.ts';

/** SND1 echo rooms (a seeded procedural reverb, effects.ts). */
export const ROOM_KINDS = ['none', 'small', 'bathroom', 'hall'] as const;
export type RoomKind = (typeof ROOM_KINDS)[number];

/** SND2 surfaces under the sitter (effects.ts `applySurface`). */
export const SURFACE_KINDS = ['none', 'wood', 'plastic', 'couch', 'bathtub'] as const;
export type SurfaceKind = (typeof SURFACE_KINDS)[number];

/**
 * Synth parameters. Every sound (fart and SFX) uses the same record; each generator reads the ones it needs.
 * `tone` and `sputter` are P3 additions to the §24 list (needed for the hiss and the rubbery cushion buzz).
 */
export interface SynthParams {
  /** Seconds (0.1–8; SND2 raised the cap from 4 for the texture and physical bases). The rendered buffer is exactly this long (at speed 1, without a room). */
  length: number;
  /** 0–1: f0 from 40 Hz (0) to 180 Hz (1). SFX: brightness. */
  pitch: number;
  /** 0–1: wet noise bursts. */
  wetness: number;
  /** 0–1: squeak glide at the end. */
  squeak: number;
  /** 0–1: sub-octave and low rumble. */
  rumble: number;
  /** 0–1: output level (the buffer peaks at 0.9 × volume). */
  volume: number;
  /** 0–1: voiced buzz (1) or breathy air hiss (0). */
  tone: number;
  /** 0–1: steady buzz (0) to choppy flapping (1). */
  sputter: number;
  // SND1 (§24.2): optional, absent = neutral (the P3 sound).
  /** Semitones added to the pitch at the start / middle / end (absent = no bend; middle absent = a straight line). */
  bendStart?: number;
  bendMid?: number;
  bendEnd?: number;
  /** 0.5–2×: plays faster (shorter) or slower (longer). */
  speed?: number;
  /** false = "pitch follows" the speed (tape style). Absent = the pitch stays. */
  keepPitch?: boolean;
  /** 0–1: vibrato depth and rate. */
  wobbleDepth?: number;
  wobbleRate?: number;
  /** 0–1: how fast it sputters (absent = from `sputter`). */
  flapRate?: number;
  /** 0–1: sharp pop (0) to soft start (1). */
  attack?: number;
  /** 0–1: how long it trails off. */
  tail?: number;
  /** 0–1: through clothes / under a blanket (a low-pass). */
  muffle?: number;
  room?: RoomKind;
  /** 0–1: echo amount (with a room). */
  roomMix?: number;
  /** SND2 (§24.4): what they sit on (absent = none). */
  surface?: SurfaceKind;
}

/** The P3 numeric params (always present). */
export type SynthParamKey = 'length' | 'pitch' | 'wetness' | 'squeak' | 'rumble' | 'volume' | 'tone' | 'sputter';
/** SND1 optional numeric params. */
export type SynthExtraKey = 'bendStart' | 'bendMid' | 'bendEnd' | 'speed' | 'wobbleDepth' | 'wobbleRate' | 'flapRate' | 'attack' | 'tail'
  | 'muffle' | 'roomMix';

export interface SynthParamDef<K extends string = SynthParamKey> {
  key: K;
  label: string;
  min: number;
  max: number;
  step: number;
}

export const SYNTH_PARAM_DEFS: readonly SynthParamDef[] = [
  { key: 'length', label: 'Length', min: 0.1, max: 8, step: 0.05 },
  { key: 'pitch', label: 'Pitch', min: 0, max: 1, step: 0.01 },
  { key: 'wetness', label: 'Wetness', min: 0, max: 1, step: 0.01 },
  { key: 'squeak', label: 'Squeak', min: 0, max: 1, step: 0.01 },
  { key: 'rumble', label: 'Rumble', min: 0, max: 1, step: 0.01 },
  { key: 'volume', label: 'Volume', min: 0, max: 1, step: 0.01 },
  { key: 'tone', label: 'Tone', min: 0, max: 1, step: 0.01 },
  { key: 'sputter', label: 'Sputter', min: 0, max: 1, step: 0.01 },
];

/** SND1 optional params (§24.2). `neutral`: a value that changes nothing (dropped by `cleanSynthParams`). */
export const SYNTH_EXTRA_DEFS: ReadonlyArray<SynthParamDef<SynthExtraKey> & { neutral?: number }> = [
  { key: 'bendStart', label: 'Bend start', min: -12, max: 12, step: 0.5 },
  { key: 'bendMid', label: 'Bend middle', min: -12, max: 12, step: 0.5 },
  { key: 'bendEnd', label: 'Bend end', min: -12, max: 12, step: 0.5 },
  { key: 'speed', label: 'Speed', min: 0.5, max: 2, step: 0.05, neutral: 1 },
  { key: 'wobbleDepth', label: 'Wobble', min: 0, max: 1, step: 0.01 },
  { key: 'wobbleRate', label: 'Wobble rate', min: 0, max: 1, step: 0.01 },
  { key: 'flapRate', label: 'Flap rate', min: 0, max: 1, step: 0.01 },
  { key: 'attack', label: 'Attack', min: 0, max: 1, step: 0.01 },
  { key: 'tail', label: 'Tail', min: 0, max: 1, step: 0.01 },
  { key: 'muffle', label: 'Muffle', min: 0, max: 1, step: 0.01, neutral: 0 },
  { key: 'roomMix', label: 'Echo', min: 0, max: 1, step: 0.01 },
];

export const DEFAULT_SYNTH_PARAMS: SynthParams = {
  length: 0.8, pitch: 0.45, wetness: 0.25, squeak: 0, rumble: 0.3, volume: 0.9, tone: 1, sputter: 0.5,
};

/**
 * Clamps every param into its range (non-finite values take the default). SND1 params are kept only when set and not
 * neutral, so the cache key (and the sound) of a P3 clip never changes.
 */
export function cleanSynthParams(p: Partial<SynthParams> | undefined): SynthParams {
  const out = { ...DEFAULT_SYNTH_PARAMS };
  for (const def of SYNTH_PARAM_DEFS) {
    const v = p?.[def.key];
    if (typeof v === 'number' && Number.isFinite(v)) out[def.key] = Math.min(def.max, Math.max(def.min, v));
  }
  for (const def of SYNTH_EXTRA_DEFS) {
    const v = p?.[def.key];
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    const c = Math.min(def.max, Math.max(def.min, v));
    if (def.neutral === undefined || c !== def.neutral) out[def.key] = c;
  }
  if (p?.keepPitch === false) out.keepPitch = false;
  if (p?.room && p.room !== 'none' && (ROOM_KINDS as readonly string[]).includes(p.room)) out.room = p.room;
  else delete out.roomMix;
  if (p?.surface && p.surface !== 'none' && (SURFACE_KINDS as readonly string[]).includes(p.surface)) out.surface = p.surface;
  return out;
}

/** The value a slider shows for an absent SND1 param (what the P3 sound uses). */
export function neutralValue(key: SynthExtraKey, p: SynthParams): number {
  switch (key) {
    case 'speed': return 1;
    case 'wobbleDepth': return 0.2;
    case 'wobbleRate': return (5.5 - 2) / 12;
    case 'flapRate': return clamp01((9 + 26 * p.sputter - 3) / 47);
    case 'attack': return Math.sqrt(Math.max(0, Math.min(0.02, p.length * 0.1) - 0.002) / 0.3);
    case 'tail': return (0.18 - 0.04) / 0.6;
    case 'roomMix': return 0.35;
    default: return 0;
  }
}

/** Seconds of the dry render (before a room's echo tail): the length at the speed. */
export const dryLength = (p: SynthParams): number => p.length / (p.speed ?? 1);

/** Fundamental of the buzz for a pitch value (40–180 Hz, exponential). */
export const fartF0 = (pitch: number): number => 40 * Math.pow(180 / 40, clamp01(pitch));

interface Burst {
  start: number;
  length: number;
  freq: number;
  amp: number;
}

/** Wet bursts: Poisson-ish times, 15–70 ms, band-passed noise at 0.8–2.8 kHz. `s`: the SND1 speed (time scale). */
function planBursts(rng: Rng, length: number, wetness: number, s: number): Burst[] {
  const bursts: Burst[] = [];
  if (wetness <= 0.01) return bursts;
  const rate = (4 + 22 * wetness) * s;
  let t = rng.range(0, 0.04);
  while (t < length * 0.95) {
    bursts.push({ start: t, length: rng.range(0.015, 0.07) / s, freq: rng.range(800, 2800), amp: rng.range(0.4, 1) * wetness });
    t += -Math.log(1 - rng.next() * 0.999) / rate;
  }
  return bursts;
}

/** Semitones of the SND1 user bend at u (0–1), or null without one. */
function userBend(p: SynthParams): ((u: number) => number) | null {
  if (p.bendStart === undefined && p.bendMid === undefined && p.bendEnd === undefined) return null;
  const a = p.bendStart ?? 0;
  const b = p.bendEnd ?? 0;
  const m = p.bendMid;
  if (m === undefined) return (u) => a + (b - a) * u;
  return (u) => (u < 0.5 ? a + (m - a) * smoothstep(0, 0.5, u) : m + (b - m) * smoothstep(0.5, 1, u));
}

/**
 * Renders a fart (mono, `sampleRate`, exactly `length / speed` seconds; dry: muffle and room are applied by
 * effects.ts). With every SND1 param absent this is the P3 render, sample for sample.
 */
export function renderFart(params: SynthParams, seed: number, sampleRate = SAMPLE_RATE): Float32Array {
  const p = cleanSynthParams(params);
  const rng = new Rng(seed);
  // SND1: speed is a time scale; the pitch follows it only with keepPitch false.
  const s = p.speed ?? 1;
  const pf = p.keepPitch === false ? s : 1;
  const length = p.length / s;
  const n = Math.max(1, Math.round(length * sampleRate));
  const out = new Float32Array(n);
  const f0 = fartF0(p.pitch) * pf;
  const bendAt = userBend(p);
  const customWobble = p.wobbleDepth !== undefined || p.wobbleRate !== undefined;
  const flutterDepth = 0.15 * (p.wobbleDepth ?? 0.2);
  const flutterRate = (2 + 12 * (p.wobbleRate ?? neutralValue('wobbleRate', p))) * s;

  // Seeded shape choices (drawn up front so the order of draws never depends on the samples).
  const startBend = rng.range(1.05, 1.3);
  const endBend = rng.range(0.7, 0.92);
  const pulseWidth = rng.range(0.18, 0.4);
  const bursts = planBursts(rng, length, p.wetness, s);
  const squeakStart = 1 - (0.15 + 0.4 * p.squeak);
  const squeakF = (420 + 380 * p.pitch) * rng.range(0.9, 1.15) * pf;
  const squeakRise = rng.range(1.4, 2.1);

  const bodyBp = new Biquad('bandpass', f0 * 3, 1.2, sampleRate);
  const toneLp = new Biquad('lowpass', (900 + 2000 * p.pitch) * pf, 0.8, sampleRate);
  const wetBp = new Biquad('bandpass', 1500, 2.5, sampleRate);
  const hissBp = new Biquad('bandpass', 3200, 0.7, sampleRate);
  const rumbleLp = new Biquad('lowpass', 110, 0.9, sampleRate);
  const squeakBp = new Biquad('bandpass', squeakF, 18, sampleRate);
  const walkLp = new OnePole(3, sampleRate);
  const gateLp = new OnePole(180, sampleRate);

  let phase = 0;
  let subPhase = 0;
  let squeakPhase = 0;
  let walk = 0;
  // Sputter LFO: each cycle draws its own rate jitter, duty and depth.
  const lfoRate = (p.flapRate === undefined ? 9 + 26 * p.sputter : 3 + 47 * p.flapRate) * s;
  let lfoPhase = 0;
  let cycleRate = lfoRate;
  let duty = 0.7;
  let depth = 1;
  let burstIndex = 0;
  const attack = p.attack === undefined ? Math.min(0.02, length * 0.1) : Math.min(length * 0.6, 0.002 + 0.3 * p.attack * p.attack);
  const release = p.tail === undefined ? Math.max(0.05, length * 0.18) : Math.max(0.01, length * (0.04 + 0.6 * p.tail));

  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const u = t / length;
    // Envelope: sharp attack, a slight sag, a soft tail.
    const env = smoothstep(0, attack, t) * (1 - 0.35 * u) * (1 - smoothstep(length - release, length, t));

    // Pitch: a bend from above to below plus a random walk (low-passed) and a little flutter.
    walk += rng.gauss() * 0.02;
    walk *= 0.9995;
    const wobble = Math.exp(walkLp.process(walk) * 0.35);
    const bend = startBend + (endBend - startBend) * smoothstep(0, 1, u);
    let f = customWobble
      ? f0 * bend * wobble * (1 + flutterDepth * Math.sin(2 * Math.PI * flutterRate * t))
      : f0 * bend * wobble * (1 + 0.03 * Math.sin(2 * Math.PI * 5.5 * s * t));
    if (bendAt) f *= Math.pow(2, bendAt(u) / 12);
    const dt = f / sampleRate;
    phase += dt;
    if (phase >= 1) phase -= 1;
    subPhase += dt * 0.5;
    if (subPhase >= 1) subPhase -= 1;

    // Sputter gate.
    lfoPhase += cycleRate / sampleRate;
    if (lfoPhase >= 1) {
      lfoPhase -= 1;
      cycleRate = lfoRate * rng.range(0.6, 1.5);
      duty = 0.85 - 0.45 * p.sputter * rng.next();
      depth = rng.range(0.55, 1);
    }
    const open = lfoPhase < duty ? 1 : 0;
    const gate = 1 - p.sputter * (1 - gateLp.process(open * depth));

    // Voiced buzz: pulse + saw, darkened, with a body resonance around the 3rd harmonic.
    const width = pulseWidth + 0.12 * Math.sin(2 * Math.PI * 1.3 * s * t);
    const osc = 0.6 * pulse(phase, dt, width) + 0.4 * saw(phase, dt);
    bodyBp.set(f * 3, 1.2);
    const voiced = toneLp.process(osc) * 0.8 + bodyBp.process(osc) * 0.9;

    // Rumble: sub-octave sine plus low noise.
    const noise = rng.signed();
    const rumble = (Math.sin(2 * Math.PI * subPhase) * 0.7 + rumbleLp.process(noise) * 3.5) * p.rumble;

    // Wet bursts.
    let wet: number;
    while (burstIndex < bursts.length && bursts[burstIndex]!.start + bursts[burstIndex]!.length < t) burstIndex++;
    const burst = bursts[burstIndex];
    if (burst && t >= burst.start) {
      const a = (t - burst.start) / burst.length;
      wetBp.set(burst.freq * (1 - 0.3 * a), 2.5);
      wet = wetBp.process(noise) * burst.amp * 3 * Math.exp(-4 * a) * (a < 0.08 ? a / 0.08 : 1);
    } else wet = wetBp.process(noise) * 0.25 * p.wetness * gate;

    // Breathy hiss when the tone is low.
    const hiss = hissBp.process(noise) * (1 - p.tone) * 1.4 * (0.6 + 0.4 * gate);

    // Squeak glide in the last part.
    let squeak = 0;
    if (p.squeak > 0.01 && u > squeakStart) {
      const su = (u - squeakStart) / (1 - squeakStart);
      const sf = squeakF * (1 + (squeakRise - 1) * su) * (1 + 0.025 * Math.sin(2 * Math.PI * 9 * s * t));
      squeakPhase += sf / sampleRate;
      if (squeakPhase >= 1) squeakPhase -= 1;
      squeakBp.set(sf, 18);
      const tone = Math.sin(2 * Math.PI * squeakPhase) * 0.8 + squeakBp.process(osc) * 2;
      squeak = tone * p.squeak * smoothstep(0, 0.15, su) * (1 - smoothstep(0.75, 1, su)) * 0.7;
    }

    const body = voiced * p.tone * gate + rumble * (0.5 + 0.5 * gate);
    out[i] = softClip((body + wet + hiss + squeak) * 1.6) * env;
  }
  normalize(out, 0.9 * p.volume);
  declick(out, sampleRate);
  return out;
}
