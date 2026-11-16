// Foley sounds (SPEC §43.10, QR10): self-generated procedural sounds (no recordings, nothing to license), rendered
// like every synth sound (plain JS, seeded, exactly `length` seconds, the same buffer for the same params and seed).
// Footsteps per surface (shod: a heel click; barefoot: a soft pat), cloth and blanket rustle, couch and chair creaks,
// bed spring squeaks, beanbag beads, box thumps and body thuds. Params: length, pitch (a ±18 % variation), tone (steps:
// 1 shod, 0 barefoot), volume. They are normal presets ("Foley" group), so a converted clip stays editable.
// Follow-up #38: when the recorded sound library has them, steps (wood, barefoot, carpet, tiptoe for slow sneaking),
// bed springs and blanket rustles play real recordings instead (`recordedFoleySource`); the rest stays procedural.
import type { SoundPreset, SynthSource } from '../presets.ts';
import { Biquad, declick, normalize, Rng, SAMPLE_RATE } from '../dsp.ts';
import { cleanSynthParams, DEFAULT_SYNTH_PARAMS, type SynthParams } from '../synth.ts';
import type { FoleyEvent } from './extract.ts';
import { resolveRecordingBase } from '../bases/render.ts';
import { type RecordingLibrary, recordingsIn } from '../bases/catalog.ts';
import { type LibraryCategory, libraryCategory, libraryPresetId } from '../library/catalog.ts';

const P = (over: Partial<SynthParams>): SynthParams => ({ ...DEFAULT_SYNTH_PARAMS, wetness: 0, squeak: 0, rumble: 0, sputter: 0, pitch: 0.5, tone: 1, ...over });
const foley = (id: string, label: string, description: string, over: Partial<SynthParams>): SoundPreset => ({
  id: `foley.${id}`, label, group: 'Foley', generator: 'foley', description, params: P(over),
});

export const FOLEY_PRESETS: readonly SoundPreset[] = [
  foley('step.wood', 'Step on wood', 'A footstep on a wooden floor', { length: 0.25, volume: 0.45 }),
  foley('step.carpet', 'Step on carpet', 'A soft footstep on carpet', { length: 0.25, volume: 0.32 }),
  foley('step.rug', 'Step on a rug', 'A footstep on a woven rug', { length: 0.25, volume: 0.34 }),
  foley('step.tiles', 'Step on tiles', 'A footstep on hard tiles', { length: 0.25, volume: 0.45 }),
  foley('step.concrete', 'Step on concrete', 'A gritty footstep on concrete', { length: 0.25, volume: 0.45 }),
  foley('step.bed', 'Step on a mattress', 'A foot sinking into a mattress', { length: 0.3, volume: 0.4 }),
  foley('cloth', 'Cloth rustle', 'Clothes rustling on a big move', { length: 0.45, volume: 0.25 }),
  foley('creak.couch', 'Couch creak', 'Cushions and springs of a couch taking a body', { length: 0.6, volume: 0.55 }),
  foley('creak.chair', 'Chair creak', 'A wooden chair creaking', { length: 0.4, volume: 0.45 }),
  foley('squeak.bed', 'Bed springs', 'Bed springs squeaking', { length: 0.7, volume: 0.5 }),
  foley('beanbag', 'Beanbag beads', 'Beads shifting in a beanbag', { length: 0.6, volume: 0.42 }),
  foley('blanket', 'Blanket rustle', 'A blanket rustling', { length: 0.9, volume: 0.3 }),
  foley('thump.box', 'Box thump', 'A hollow cardboard thump', { length: 0.35, volume: 0.6 }),
  foley('thump.crate', 'Crate knock', 'A wooden crate knock', { length: 0.35, volume: 0.6 }),
  foley('thud', 'Body thud', 'Someone landing on the floor', { length: 0.5, volume: 0.8 }),
];

export const FOLEY_PRESET_IDS = FOLEY_PRESETS.map((p) => p.id);
const BY_ID = new Map(FOLEY_PRESETS.map((p) => [p.id, p]));

/** The preset of a foley event (by kind, then the surface or the seat). */
export function foleyPresetFor(e: Pick<FoleyEvent, 'kind' | 'surface' | 'seat'>): string {
  switch (e.kind) {
    case 'step': return `foley.step.${e.surface ?? 'wood'}`;
    case 'creak': return e.seat === 'chair' ? 'foley.creak.chair' : 'foley.creak.couch';
    case 'squeak': return 'foley.squeak.bed';
    case 'beanbag': return 'foley.beanbag';
    case 'blanket': return 'foley.blanket';
    case 'thump': return e.seat === 'crate' ? 'foley.thump.crate' : 'foley.thump.box';
    case 'thud': return 'foley.thud';
    default: return 'foley.cloth';
  }
}

/** Steps slower than this loudness (root speed ≈ 0.35 m/s and under) are sneaking: tiptoes when recorded. */
const SNEAK_SIZE = 0.42;

/** Follow-up #38: the recorded category of a foley event (null = procedural). */
export function recordedFoleyCategory(e: Pick<FoleyEvent, 'kind' | 'surface' | 'shod' | 'size'>): LibraryCategory | null {
  switch (e.kind) {
    case 'step': {
      if (e.surface === 'bed') return null;
      if (e.size <= SNEAK_SIZE) return 'tiptoe';
      if (e.surface === 'carpet' || e.surface === 'rug') return 'step_carpet';
      return e.shod === false ? 'step_barefoot' : 'step_wood';
    }
    case 'squeak': return 'bed_creak';
    case 'blanket': return 'blanket';
    default: return null;
  }
}

/**
 * Follow-up #38: the recorded source of a foley event when the library has its category (the seed picks the take,
 * resolved now so the clip knows its length; a small seeded pitch variation), else null.
 */
export function recordedFoleySource(e: FoleyEvent, lib: RecordingLibrary | null): SynthSource | null {
  const category = recordedFoleyCategory(e);
  if (!category || !lib || !recordingsIn(lib, category).length) return null;
  const rng = new Rng(e.seed ^ 0x2545f491);
  const params: SynthParams = { ...DEFAULT_SYNTH_PARAMS, length: 1, pitch: Math.round((0.5 + rng.range(-0.03, 0.03)) * 1000) / 1000, volume: libraryCategory(category)?.volume ?? 0.4 };
  const seed = e.seed >>> 0;
  return { type: 'synth', preset: libraryPresetId(category), params, seed, base: resolveRecordingBase({ kind: 'recording', category }, seed, lib) };
}

/** The synth source of a foley event: its preset, a seeded pitch variation, shod or barefoot, its length. */
export function foleySource(e: FoleyEvent): SynthSource {
  const id = foleyPresetFor(e);
  const preset = BY_ID.get(id) ?? FOLEY_PRESETS[0]!;
  const rng = new Rng(e.seed);
  const params: SynthParams = { ...preset.params, pitch: Math.round((0.5 + rng.range(-0.15, 0.15)) * 100) / 100 };
  if (e.kind === 'step') params.tone = e.shod === false ? 0 : 1;
  if (e.length !== undefined) params.length = Math.round(e.length * 100) / 100;
  return { type: 'synth', preset: id, params, seed: e.seed >>> 0 };
}

// ---- Building blocks (add into `out` from sample `at`) ----

/** A decaying sine thump with a quick downward pitch drop. */
function thump(out: Float32Array, sr: number, at: number, f0: number, decay: number, amp: number): void {
  let phase = 0;
  const n = Math.min(out.length - at, Math.ceil(decay * 8 * sr));
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = f0 * (1 + 0.6 * Math.exp(-t / 0.008));
    phase += (2 * Math.PI * f) / sr;
    const env = Math.min(1, t / 0.0015) * Math.exp(-t / decay);
    out[at + i]! += Math.sin(phase) * env * amp;
  }
}

/** Filtered noise with a fast attack and an exponential decay. */
function burst(out: Float32Array, sr: number, rng: Rng, at: number, filter: Biquad, decay: number, amp: number, attack = 0.001): void {
  const n = Math.min(out.length - at, Math.ceil(decay * 8 * sr));
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const env = Math.min(1, t / attack) * Math.exp(-t / decay);
    out[at + i]! += filter.process(rng.signed()) * env * amp;
  }
}

/** A sine glide (a spring squeak) with an inharmonic partial, under a smooth envelope. */
function chirp(out: Float32Array, sr: number, at: number, f0: number, f1: number, len: number, amp: number): void {
  let p1 = 0;
  let p2 = 0;
  const n = Math.min(out.length - at, Math.ceil(len * sr));
  for (let i = 0; i < n; i++) {
    const u = i / n;
    const f = f0 + (f1 - f0) * u;
    p1 += (2 * Math.PI * f) / sr;
    p2 += (2 * Math.PI * f * 2.71) / sr;
    const env = Math.sin(Math.PI * Math.min(1, u * 1.15)) ** 2;
    out[at + i]! += (Math.sin(p1) + 0.3 * Math.sin(p2)) * env * amp;
  }
}

/** Stick-slip clicks at a (gliding) rate through a resonance: creaks, bead rattles. */
function crackle(out: Float32Array, sr: number, rng: Rng, at: number, len: number, rate0: number, rate1: number, filter: Biquad, amp: number): void {
  const n = Math.min(out.length - at, Math.ceil(len * sr));
  let next = 0;
  for (let i = 0; i < n; i++) {
    const u = i / n;
    let x = 0;
    if (i >= next) {
      x = rng.range(0.4, 1) * (rng.next() < 0.5 ? -1 : 1);
      const rate = rate0 + (rate1 - rate0) * u;
      next = i + Math.max(1, Math.round((sr / rate) * rng.range(0.6, 1.4)));
    }
    const env = Math.sin(Math.PI * Math.min(1, u)) ** 0.7;
    out[at + i]! += filter.process(x) * env * amp;
  }
}

/** Band-limited noise with a few seeded swishes: cloth and blanket rustle. */
function rustle(out: Float32Array, sr: number, rng: Rng, lo: number, hi: number, swishes: number, amp: number): void {
  const hp = new Biquad('highpass', lo, 0.7, sr);
  const lp = new Biquad('lowpass', hi, 0.7, sr);
  const lp2 = new Biquad('lowpass', hi * 1.2, 0.7, sr);
  const centres = Array.from({ length: swishes }, (_, k) => (k + rng.range(0.2, 0.8)) / swishes);
  const widths = centres.map(() => rng.range(0.08, 0.2));
  const gains = centres.map(() => rng.range(0.5, 1));
  for (let i = 0; i < out.length; i++) {
    const u = i / out.length;
    let env = 0;
    centres.forEach((c, k) => {
      const d = (u - c) / widths[k]!;
      env += gains[k]! * Math.exp(-d * d);
    });
    const crisp = rng.next() < 0.002 ? rng.signed() * 3 : 0;
    out[i]! += lp2.process(lp.process(hp.process(rng.signed() + crisp))) * Math.min(1.4, env) * amp;
  }
}

// ---- Generators ----

function step(surface: string, p: SynthParams, rng: Rng, out: Float32Array, sr: number): void {
  const m = 2 ** ((p.pitch - 0.5) * 1.2);
  const shod = p.tone >= 0.5;
  const heel = 0;
  const ball = Math.round(rng.range(0.035, 0.06) * sr);
  switch (surface) {
    case 'carpet':
    case 'rug':
      thump(out, sr, heel, 75 * m, 0.035, 0.8);
      burst(out, sr, rng, heel, new Biquad('lowpass', (surface === 'rug' ? 700 : 480) * m, 0.7, sr), 0.045, 0.9);
      burst(out, sr, rng, ball, new Biquad('bandpass', 1600 * m, 0.8, sr), 0.06, surface === 'rug' ? 0.35 : 0.2, 0.01);
      break;
    case 'tiles':
      thump(out, sr, heel, 140 * m, 0.02, 0.5);
      if (shod) burst(out, sr, rng, heel, new Biquad('highpass', 3500 * m, 0.7, sr), 0.006, 1.4);
      else burst(out, sr, rng, heel, new Biquad('bandpass', 1200 * m, 1.2, sr), 0.014, 1.1);
      burst(out, sr, rng, heel, new Biquad('bandpass', 2800 * m, 12, sr), 0.05, shod ? 1.2 : 0.4);
      burst(out, sr, rng, ball, new Biquad('bandpass', 2200 * m, 1, sr), 0.01, shod ? 0.5 : 0.3);
      break;
    case 'concrete':
      thump(out, sr, heel, 120 * m, 0.025, 0.7);
      burst(out, sr, rng, heel, new Biquad('highpass', 2500 * m, 0.7, sr), 0.03, shod ? 0.7 : 0.25);
      if (shod) burst(out, sr, rng, heel, new Biquad('highpass', 4000 * m, 0.7, sr), 0.005, 0.8);
      burst(out, sr, rng, ball, new Biquad('highpass', 2000 * m, 0.7, sr), 0.04, shod ? 0.4 : 0.15, 0.008);
      break;
    case 'bed':
      thump(out, sr, heel, 65 * m, 0.06, 0.8);
      burst(out, sr, rng, heel, new Biquad('lowpass', 300 * m, 0.7, sr), 0.08, 0.8, 0.01);
      chirp(out, sr, Math.round(0.03 * sr), 900 * m, 1300 * m, 0.12, 0.18);
      break;
    default: // wood
      thump(out, sr, heel, 105 * m, 0.035, 1);
      burst(out, sr, rng, heel, new Biquad('bandpass', (shod ? 2400 : 1300) * m, 1, sr), shod ? 0.012 : 0.02, shod ? 0.9 : 0.35);
      burst(out, sr, rng, heel, new Biquad('bandpass', 420 * m, 6, sr), 0.06, 0.5);
      burst(out, sr, rng, ball, new Biquad('bandpass', 1800 * m, 1, sr), 0.012, shod ? 0.4 : 0.2);
  }
}

function render(kind: string, p: SynthParams, rng: Rng, out: Float32Array, sr: number): void {
  const m = 2 ** ((p.pitch - 0.5) * 1.2);
  const len = out.length / sr;
  if (kind.startsWith('step.')) return step(kind.slice(5), p, rng, out, sr);
  switch (kind) {
    case 'cloth':
      rustle(out, sr, rng, 1100 * m, 4500 * m, 2 + Math.floor(rng.range(0, 2)), 1);
      return;
    case 'blanket':
      rustle(out, sr, rng, 450 * m, 2200 * m, 3 + Math.floor(len * 2), 1);
      return;
    case 'creak.couch':
      burst(out, sr, rng, 0, new Biquad('lowpass', 420 * m, 0.7, sr), 0.12, 1.2, 0.02);
      thump(out, sr, 0, 70 * m, 0.06, 0.6);
      crackle(out, sr, rng, Math.round(0.06 * sr), len * 0.6, 55 * m, 30 * m, new Biquad('bandpass', 720 * m, 6, sr), 1.4);
      crackle(out, sr, rng, Math.round(0.1 * sr), len * 0.45, 40 * m, 25 * m, new Biquad('bandpass', 260 * m, 8, sr), 1.2);
      return;
    case 'creak.chair':
      thump(out, sr, 0, 170 * m, 0.02, 0.5);
      crackle(out, sr, rng, Math.round(0.02 * sr), len * 0.7, 90 * m, 35 * m, new Biquad('bandpass', 950 * m, 10, sr), 1.6);
      return;
    case 'squeak.bed': {
      thump(out, sr, 0, 62 * m, 0.07, 0.8);
      burst(out, sr, rng, 0, new Biquad('lowpass', 320 * m, 0.7, sr), 0.1, 0.8, 0.01);
      const count = 2 + Math.floor(rng.range(0, 2));
      for (let k = 0; k < count; k++) {
        const at = Math.round((0.03 + k * rng.range(0.13, 0.18)) * sr);
        const f0 = rng.range(1050, 1350) * m;
        chirp(out, sr, at, f0, f0 * rng.range(0.78, 1.25), rng.range(0.1, 0.16), 0.35 * 0.7 ** k);
      }
      return;
    }
    case 'beanbag':
      burst(out, sr, rng, 0, new Biquad('lowpass', 380 * m, 0.7, sr), 0.1, 0.7, 0.02);
      crackle(out, sr, rng, 0, len * 0.9, 600, 150, new Biquad('bandpass', 3800 * m, 1.5, sr), 1.2);
      crackle(out, sr, rng, Math.round(0.02 * sr), len * 0.6, 300, 80, new Biquad('bandpass', 2200 * m, 2, sr), 0.8);
      return;
    case 'thump.box':
      thump(out, sr, 0, 95 * m, 0.07, 1);
      burst(out, sr, rng, 0, new Biquad('bandpass', 220 * m, 3, sr), 0.06, 1.4);
      burst(out, sr, rng, Math.round(0.004 * sr), new Biquad('highpass', 3000 * m, 0.7, sr), 0.03, 0.25);
      return;
    case 'thump.crate':
      thump(out, sr, 0, 160 * m, 0.04, 0.8);
      burst(out, sr, rng, 0, new Biquad('bandpass', 600 * m, 8, sr), 0.08, 1.4);
      burst(out, sr, rng, 0, new Biquad('highpass', 2500 * m, 0.7, sr), 0.006, 0.6);
      return;
    case 'thud':
      thump(out, sr, 0, 52 * m, 0.12, 1);
      thump(out, sr, Math.round(0.01 * sr), 90 * m, 0.05, 0.5);
      burst(out, sr, rng, 0, new Biquad('lowpass', 260 * m, 0.7, sr), 0.15, 1);
      burst(out, sr, rng, Math.round(0.015 * sr), new Biquad('bandpass', 900 * m, 1, sr), 0.1, 0.3, 0.01);
      return;
    default:
      rustle(out, sr, rng, 1000, 4000, 2, 1);
  }
}

/** Renders a foley preset (`foley.<kind>`) into mono samples, exactly `length` seconds, peak 0.9 × volume. */
export function renderFoley(presetId: string, params: SynthParams, seed: number, sampleRate = SAMPLE_RATE): Float32Array {
  const p = cleanSynthParams(params);
  const out = new Float32Array(Math.max(1, Math.round(p.length * sampleRate)));
  render(presetId.replace(/^foley\./, ''), p, new Rng(seed), out, sampleRate);
  for (let i = 0; i < out.length; i++) if (!Number.isFinite(out[i]!)) out[i] = 0;
  normalize(out, 0.9 * p.volume);
  declick(out, sampleRate, 0.002);
  return out;
}
