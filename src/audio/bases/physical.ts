// Physical model (SPEC §24.4, SND2): a self-made engine for the mechanism. A one-mass valve (lip-reed style mass and
// spring, pressed shut at rest) is pushed open by the driving pressure; the flow through it follows Bernoulli
// (area × √pressure) and its suction, felt a quarter period later, pulls the valve shut again: a self-sustained flap
// above a pressure threshold, limited by the walls (inelastic collisions). The radiated sound is the flow's change,
// coloured by two resonances of a short fleshy cavity (tight ↔ boomy), plus flow-modulated turbulence noise (airiness)
// and seeded bubble pops on valve openings (moisture). Fixed-step semi-implicit integration at the output rate with
// clamped state, so it never blows up. Pure: same params and seed, same samples.
import { Biquad, declick, normalize, OnePole, Rng, softClip } from '../dsp.ts';
import type { SynthParams } from '../synth.ts';
import { bendAt, PHYSICAL_DEFAULTS, type PhysicalBase, type PressureShape } from './types.ts';

/** Natural frequency of the valve (Hz) for a tension 0–1: 35–240 Hz, exponential. */
export const valveHz = (tension: number): number => 35 * Math.pow(240 / 35, Math.min(1, Math.max(0, tension)));

/** Relative pressure (0–1) of a shape at u (0–1); `pulses` uses the seeded pulse count. */
export function pressureAt(shape: PressureShape, u: number, pulses = 3): number {
  switch (shape) {
    case 'steady': return 1;
    case 'burst': return 0.35 + 0.65 * Math.exp(-3.2 * u);
    case 'swell': return Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0, u))), 0.6);
    case 'fade': return 1 - 0.7 * u;
    case 'pulses': return 0.15 + 0.85 * Math.pow(Math.abs(Math.sin(Math.PI * pulses * u)), 0.7);
    default: return 1;
  }
}

interface Bubble {
  age: number;
  life: number;
  freq: number;
  amp: number;
  phase: number;
}

/** Renders the physical model (mono, `length / speed` seconds, normalized to 0.9 × volume). */
export function renderPhysical(base: PhysicalBase, p: SynthParams, seed: number, sampleRate: number): Float32Array {
  const b = { ...PHYSICAL_DEFAULTS, ...base };
  const rng = new Rng(seed >>> 0);
  const speed = p.speed ?? 1;
  const pf = p.keepPitch === false ? speed : 1;
  const length = p.length / speed;
  const n = Math.max(1, Math.round(length * sampleRate));
  const out = new Float32Array(n);
  const dt = 1 / sampleRate;

  // Valve: natural frequency from the tension, ±1 octave from the shared pitch (0.5 = none).
  const f0 = Math.min(600, valveHz(b.tension) * Math.pow(2, (p.pitch - 0.5) * 2) * pf);
  const q = 5 + 3 * (1 - b.irregularity);
  const air = b.airiness;
  const rest = -0.3 * (1 - air) + 0.7 * air * air; // pressed shut (< 0) … held open (airy)
  const drive = 0.85 + 0.3 * (1 - air);
  const suction = 1.7 * (1 - 0.85 * air);
  const xMin = -0.35;
  const xMax = 1.6;
  const pulses = 2 + Math.floor(rng.next() * 4);
  const delay = new Float32Array(Math.max(2, Math.round(sampleRate / (4 * f0))));
  let di = 0;

  // Cavity (body): tight = higher, damped; boomy = low, resonant.
  const f1 = 520 * Math.pow(110 / 520, b.body);
  const cav1 = new Biquad('bandpass', f1 * pf, 1.6 + 3 * b.body, sampleRate);
  const cav2 = new Biquad('bandpass', f1 * 2.4 * pf, 3, sampleRate);
  const boom = new Biquad('lowpass', 160 * pf, 0.9, sampleRate);
  const turbBp = new Biquad('bandpass', (1800 + 1600 * air) * pf, 0.8, sampleRate);
  const hissBp = new Biquad('bandpass', 4200, 0.7, sampleRate);
  const jitterLp = new OnePole(6, sampleRate);
  const shimmerLp = new OnePole(20, sampleRate);

  const attack = p.attack === undefined ? Math.min(0.006, length * 0.1) : Math.min(length * 0.6, 0.002 + 0.3 * p.attack * p.attack);
  const release = p.tail === undefined ? Math.max(0.03, length * 0.12) : Math.max(0.01, length * (0.04 + 0.6 * p.tail));

  let x = rest;
  let v = 0;
  let prevU = 0;
  let wasOpen = false;
  let walk = 0;
  let stutter = 0;
  const bubbles: Bubble[] = [];

  for (let i = 0; i < n; i++) {
    const t = i * dt;
    const u = t / length;
    const env = Math.min(1, t / attack) * Math.min(1, Math.max(0, (length - t) / release));
    // Irregularity: a slow random walk on the frequency, shimmer on the pressure, short stutters (near closures).
    walk += rng.gauss() * 0.03 * b.irregularity;
    walk *= 0.9997;
    const jitter = jitterLp.process(walk);
    if (stutter <= 0 && rng.next() < (b.irregularity * 6) / sampleRate) stutter = rng.range(0.015, 0.06) * sampleRate;
    const stutterGain = stutter > 0 ? 0.25 : 1;
    if (stutter > 0) stutter--;
    const shimmer = 1 + 0.25 * b.irregularity * shimmerLp.process(rng.signed());
    const pressure = Math.max(0, b.pressure * pressureAt(b.shape, u, pulses) * env * shimmer * stutterGain);

    const w = 2 * Math.PI * f0 * Math.pow(2, bendAt(p, u) / 12) * Math.exp(0.25 * jitter);
    const late = delay[di]!;
    const force = w * w * (rest + drive * pressure - x - suction * late) - (w / q) * v;
    v += force * dt;
    x += v * dt;
    // The walls: an inelastic stop when closing, a soft one when wide open.
    if (x < xMin) {
      x = xMin;
      v = -v * 0.2;
    } else if (x > xMax) {
      x = xMax;
      v = -v * 0.3;
    }
    if (!Number.isFinite(x) || !Number.isFinite(v)) {
      x = rest;
      v = 0;
    }
    v = Math.max(-w * 4, Math.min(w * 4, v));

    const open = Math.max(0, x);
    const flow = open * Math.sqrt(pressure);
    delay[di] = flow;
    di = (di + 1) % delay.length;
    const dU = (flow - prevU) * (sampleRate / (2 * Math.PI * f0));
    prevU = flow;

    // Bubble pops when the valve opens (moisture).
    const isOpen = open > 0.02;
    if (isOpen && !wasOpen && b.moisture > 0 && rng.next() < b.moisture * 0.7 && bubbles.length < 16) {
      bubbles.push({ age: 0, life: rng.range(0.004, 0.022) * sampleRate, freq: rng.range(450, 2400), amp: rng.range(0.3, 1) * b.moisture * Math.min(1, pressure * 1.5), phase: 0 });
    }
    wasOpen = isOpen;
    let pops = 0;
    for (let k = bubbles.length - 1; k >= 0; k--) {
      const bu = bubbles[k]!;
      const a = bu.age / bu.life;
      bu.phase += (bu.freq * (1 + 1.3 * a)) / sampleRate;
      pops += Math.sin(2 * Math.PI * bu.phase) * bu.amp * Math.exp(-3 * a) * Math.min(1, bu.age / 24);
      bu.age++;
      if (bu.age >= bu.life) bubbles.splice(k, 1);
    }

    const noise = rng.signed();
    const voiced = 0.45 * dU + 1.3 * cav1.process(dU) + 0.55 * cav2.process(dU) + 1.2 * b.body * boom.process(flow);
    const turbulence = turbBp.process(noise) * flow * (0.35 + 2.2 * air) + hissBp.process(noise) * air * air * Math.sqrt(pressure) * 0.8;
    const s = softClip((voiced * (1 - 0.7 * air) + turbulence + pops * 0.8) * 1.4) * env;
    out[i] = Number.isFinite(s) ? s : 0;
  }
  normalize(out, 0.9 * p.volume);
  declick(out, sampleRate, 0.002);
  return out;
}
