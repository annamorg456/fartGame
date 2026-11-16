// Procedural sound effects (SPEC §24, P3): whoopee cushion deflate, glass break (stink bomb), and first attempts at a
// cough and a laugh. Same rules as the fart synth: plain JS, seeded, exactly `length` seconds, the same buffer for the
// same parameters and seed. The cough and laugh are formant-filtered noise and glottal pulses; they are expected to
// sound synthetic (SPEC §17), see the P3 log for the proposed CC0 recordings.
import { Biquad, clamp01, declick, normalize, pulse, Rng, SAMPLE_RATE, smoothstep, softClip } from './dsp.ts';
import { cleanSynthParams, type SynthParams } from './synth.ts';

const samplesOf = (length: number, sampleRate: number): Float32Array =>
  new Float32Array(Math.max(1, Math.round(length * sampleRate)));

/** Rubber nozzle letting the air out: a flapping buzz falling in pitch with an airy hiss that dies away. */
export function renderDeflate(params: SynthParams, seed: number, sampleRate = SAMPLE_RATE): Float32Array {
  const p = cleanSynthParams(params);
  const rng = new Rng(seed);
  const out = samplesOf(p.length, sampleRate);
  const fStart = 160 + 220 * p.pitch;
  const fEnd = fStart * rng.range(0.3, 0.45);
  const flapRate = rng.range(22, 34);
  const reson = new Biquad('bandpass', 700, 1.5, sampleRate);
  const hiss = new Biquad('bandpass', 2400, 0.8, sampleRate);
  const lp = new Biquad('lowpass', 2200, 0.7, sampleRate);
  let phase = 0;
  let flap = 0;
  let flapDepth = 1;
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const u = t / p.length;
    const f = fEnd + (fStart - fEnd) * Math.pow(1 - u, 1.6) * (1 + 0.04 * rng.signed());
    const dt = f / sampleRate;
    phase += dt;
    if (phase >= 1) phase -= 1;
    flap += (flapRate * (1 - 0.5 * u)) / sampleRate;
    if (flap >= 1) {
      flap -= 1;
      flapDepth = rng.range(0.5, 1);
    }
    const gate = 0.35 + 0.65 * flapDepth * (flap < 0.6 ? 1 : 0.2);
    const osc = pulse(phase, dt, 0.3);
    reson.set(500 + 900 * (1 - u), 1.5);
    const buzz = (lp.process(osc) * 0.6 + reson.process(osc)) * gate;
    const air = hiss.process(rng.signed()) * (0.8 + 0.6 * u) * 1.5;
    const env = smoothstep(0, 0.02, t) * (1 - smoothstep(0.7, 1, u));
    out[i] = softClip((buzz + air) * 1.4) * env;
  }
  normalize(out, 0.9 * p.volume);
  declick(out, sampleRate);
  return out;
}

/** Glass vial breaking: a sharp crack, then seeded shards ringing at inharmonic high partials and tinkling bits. */
export function renderGlass(params: SynthParams, seed: number, sampleRate = SAMPLE_RATE): Float32Array {
  const p = cleanSynthParams(params);
  const rng = new Rng(seed);
  const out = samplesOf(p.length, sampleRate);
  const crackHp = new Biquad('highpass', 1800, 0.7, sampleRate);
  const n = out.length;
  // Crack: 3 ms attack, ~70 ms decay of bright noise, with a low thump.
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const noise = rng.signed();
    const crack = crackHp.process(noise) * Math.exp(-t / 0.07) * smoothstep(0, 0.003, t);
    const thump = Math.sin(2 * Math.PI * 90 * t) * Math.exp(-t / 0.04) * 0.6;
    out[i] = crack * 1.4 + thump;
  }
  // Shards: 14–24 rings, most in the first 0.4 s.
  const shards = 14 + Math.floor(rng.next() * 11);
  const bright = 0.6 + 0.8 * p.pitch;
  for (let s = 0; s < shards; s++) {
    const start = Math.min(p.length * 0.85, Math.pow(rng.next(), 2.2) * Math.min(0.6, p.length * 0.7));
    const decay = rng.range(0.03, 0.22);
    const amp = rng.range(0.15, 0.6) * (s === 0 ? 1.5 : 1);
    const base = rng.range(2200, 5200) * bright;
    const ratios = [1, rng.range(1.4, 1.9), rng.range(2.3, 3.1)];
    const i0 = Math.floor(start * sampleRate);
    const i1 = Math.min(n, i0 + Math.floor(decay * 6 * sampleRate));
    for (let i = i0; i < i1; i++) {
      const t = (i - i0) / sampleRate;
      let v = 0;
      for (let k = 0; k < ratios.length; k++) v += Math.sin(2 * Math.PI * base * ratios[k]! * t) / (k + 1);
      out[i] = out[i]! + v * amp * Math.exp(-t / decay) * smoothstep(0, 0.001, t);
    }
  }
  for (let i = 0; i < n; i++) out[i] = softClip(out[i]! * 1.2) * (1 - smoothstep(0.85, 1, i / n));
  normalize(out, 0.9 * p.volume);
  declick(out, sampleRate);
  return out;
}

interface FormantSet {
  f: readonly number[];
  q: readonly number[];
  g: readonly number[];
}

/** Parallel band-pass formants for a vowel-ish color. */
function formants(set: FormantSet, sampleRate: number): (x: number) => number {
  const filters = set.f.map((f, k) => new Biquad('bandpass', f, set.q[k] ?? 5, sampleRate));
  return (x) => {
    let y = 0;
    for (let k = 0; k < filters.length; k++) y += filters[k]!.process(x) * (set.g[k] ?? 1);
    return y;
  };
}

/** Cough: one to three bursts, each a glottal onset plus a noisy formant blast that decays quickly. */
export function renderCough(params: SynthParams, seed: number, sampleRate = SAMPLE_RATE): Float32Array {
  const p = cleanSynthParams(params);
  const rng = new Rng(seed);
  const out = samplesOf(p.length, sampleRate);
  const count = Math.max(1, Math.min(3, Math.round(p.length / 0.35)));
  const f0 = 110 + 120 * p.pitch;
  const spacing = (p.length * 0.9) / count;
  for (let c = 0; c < count; c++) {
    const start = c * spacing + rng.range(0, 0.03);
    const len = Math.min(spacing * rng.range(0.75, 0.95), p.length - start);
    const shape = formants({ f: [rng.range(450, 650), rng.range(1300, 1800), 2600], q: [4, 6, 5], g: [1, 0.7, 0.35] }, sampleRate);
    const amp = c === 0 ? 1 : rng.range(0.55, 0.85);
    const i0 = Math.floor(start * sampleRate);
    const i1 = Math.min(out.length, i0 + Math.floor(len * sampleRate));
    let phase = 0;
    for (let i = i0; i < i1; i++) {
      const t = (i - i0) / sampleRate;
      const u = t / len;
      const f = f0 * (1.2 - 0.4 * u);
      const dt = f / sampleRate;
      phase += dt;
      if (phase >= 1) phase -= 1;
      const voice = pulse(phase, dt, 0.12) * Math.exp(-t / 0.05) * 0.5;
      const noise = rng.signed();
      const env = smoothstep(0, 0.008, t) * Math.exp(-t / (len * 0.35));
      out[i] = out[i]! + shape(noise * 1.6 + voice) * env * amp;
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = softClip(out[i]! * 2);
  normalize(out, 0.9 * p.volume);
  declick(out, sampleRate);
  return out;
}

/** Laugh: "ha-ha-ha", four to seven syllables of aspiration plus a voiced "a" falling in pitch. */
export function renderLaugh(params: SynthParams, seed: number, sampleRate = SAMPLE_RATE): Float32Array {
  const p = cleanSynthParams(params);
  const rng = new Rng(seed);
  const out = samplesOf(p.length, sampleRate);
  const syllable = rng.range(0.17, 0.23);
  const count = Math.max(2, Math.min(9, Math.floor((p.length * 0.92) / syllable)));
  const f0 = 170 + 160 * p.pitch;
  const vowel = formants({ f: [800, 1200, 2600], q: [6, 8, 8], g: [1, 0.6, 0.25] }, sampleRate);
  const breath = new Biquad('bandpass', 1600, 0.8, sampleRate);
  let phase = 0;
  for (let s = 0; s < count; s++) {
    const start = s * syllable + rng.range(-0.01, 0.01);
    const len = syllable * rng.range(0.6, 0.75);
    const pitch = f0 * (1.15 - 0.35 * (s / count)) * rng.range(0.95, 1.05);
    const amp = (1 - 0.4 * (s / count)) * rng.range(0.8, 1);
    const i0 = Math.max(0, Math.floor(start * sampleRate));
    const i1 = Math.min(out.length, i0 + Math.floor(len * sampleRate));
    for (let i = i0; i < i1; i++) {
      const t = (i - i0) / sampleRate;
      const u = clamp01(t / len);
      const f = pitch * (1.08 - 0.18 * u) * (1 + 0.02 * Math.sin(2 * Math.PI * 6 * t));
      const dt = f / sampleRate;
      phase += dt;
      if (phase >= 1) phase -= 1;
      const noise = rng.signed();
      const h = breath.process(noise) * (1 - smoothstep(0.1, 0.3, u)) * 0.9;
      const voiced = vowel(pulse(phase, dt, 0.15) * 0.8 + noise * 0.08) * smoothstep(0.12, 0.25, u);
      const env = smoothstep(0, 0.02, t) * (1 - smoothstep(0.7, 1, u));
      out[i] = out[i]! + (h + voiced) * env * amp;
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = softClip(out[i]! * 1.8);
  normalize(out, 0.9 * p.volume);
  declick(out, sampleRate);
  return out;
}

/** Aerosol can (P4 spray can and air freshener): a hissing jet with a quick attack, a slight flutter and a sputtering tail. */
export function renderSpray(params: SynthParams, seed: number, sampleRate = SAMPLE_RATE): Float32Array {
  const p = cleanSynthParams(params);
  const rng = new Rng(seed);
  const out = samplesOf(p.length, sampleRate);
  const hiss = new Biquad('bandpass', 3200 + 2600 * p.pitch, 0.7, sampleRate);
  const body = new Biquad('bandpass', 900 + 500 * p.pitch, 1.2, sampleRate);
  const flutterRate = rng.range(5, 9);
  const flutterPhase = rng.range(0, Math.PI * 2);
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const u = t / p.length;
    const noise = rng.signed();
    const flutter = 1 + 0.12 * Math.sin(Math.PI * 2 * flutterRate * t + flutterPhase);
    const sputter = u > 0.85 ? 0.4 + 0.6 * clamp01(rng.next() * 2 - 0.3) : 1;
    const env = smoothstep(0, 0.03, t) * (1 - smoothstep(0.88, 1, u));
    out[i] = softClip((hiss.process(noise) * 1.6 + body.process(noise) * 0.35) * flutter * sputter) * env;
  }
  normalize(out, 0.9 * p.volume);
  declick(out, sampleRate);
  return out;
}
