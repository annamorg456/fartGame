// Real texture (SPEC §24.4, SND2): new farts of any length (0.2–8 s) from grains of a category's real recordings.
// Grains of 30–120 ms are scheduled at the flap rate with seeded jitter, read from a seeded pool (wet grains from wet
// recordings by `wetMix`), pitch-shifted per grain (shared pitch + bend + roughness jitter), Hann-windowed, under an
// attack / sag / tail envelope. A pure function of the params, the pool and the seed.
import { declick, normalize, Rng } from '../dsp.ts';
import type { SynthParams } from '../synth.ts';
import { type FartCategory, type RecordingLibrary, recordingsIn } from './catalog.ts';
import { type PcmSource, readCubic } from './recorded.ts';
import { bendAt, pitchShift, TEXTURE_DEFAULTS, type TextureBase } from './types.ts';

/** Most recordings a texture reads from (main pool) and from the wet pool. */
export const MAX_POOL = 8;
export const MAX_WET_POOL = 4;

export interface Grain {
  /** Seconds from the start of the output. */
  t: number;
  /** Seconds of output. */
  dur: number;
  /** Index into the main pool, or `main.length + i` for wet pool entry i. */
  src: number;
  /** 0–1: where in the source the grain starts. */
  pos: number;
  /** Playback rate (pitch ratio). */
  rate: number;
  gain: number;
}

function shuffled<T>(items: readonly T[], rng: Rng): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** The recordings a texture reads (seeded, deterministic for the same library). */
export function texturePool(lib: RecordingLibrary | null, base: Pick<TextureBase, 'category' | 'wetMix'>, seed: number): { main: string[]; wet: string[] } {
  const rng = new Rng((Math.floor(Math.abs(seed)) ^ 0x7e57) >>> 0);
  const ids = (c: FartCategory): string[] => recordingsIn(lib, c).map((r) => r.id).sort();
  const main = shuffled(ids(base.category), rng).slice(0, MAX_POOL);
  const wetMix = base.wetMix ?? TEXTURE_DEFAULTS.wetMix;
  const wet = wetMix > 0 ? shuffled(ids('wet').filter((id) => !main.includes(id)), rng).slice(0, MAX_WET_POOL) : [];
  return { main, wet };
}

export interface GrainPlanInput {
  /** Output seconds. */
  length: number;
  params: SynthParams;
  base: TextureBase;
  seed: number;
  /** Seconds of every main pool source, then every wet pool source. */
  mainSeconds: readonly number[];
  wetSeconds: readonly number[];
}

/** Grains per second at a flap rate (0–1), before the speed. */
export const grainRate = (flapRate: number): number => 8 + 52 * Math.min(1, Math.max(0, flapRate));

/** The grain schedule (pure, deterministic): every grain starts inside [0, length). */
export function planGrains(o: GrainPlanInput): Grain[] {
  const p = o.params;
  const flap = o.base.flapRate ?? TEXTURE_DEFAULTS.flapRate;
  const rough = o.base.roughness ?? TEXTURE_DEFAULTS.roughness;
  const wetMix = o.wetSeconds.length ? (o.base.wetMix ?? TEXTURE_DEFAULTS.wetMix) : 0;
  const speed = p.speed ?? 1;
  const tape = p.keepPitch === false ? speed : 1;
  const rate = grainRate(flap) * speed;
  const period = 1 / rate;
  const rng = new Rng(o.seed >>> 0);
  const grains: Grain[] = [];
  if (!o.mainSeconds.length && !o.wetSeconds.length) return grains;
  const shift = pitchShift(p);
  for (let k = 0; ; k++) {
    const t = k * period + rough * 0.35 * period * rng.signed();
    if (k * period >= o.length) break;
    const u = Math.min(1, Math.max(0, t / o.length));
    const dur = Math.min(0.12, Math.max(0.03, 1.5 * period * (1 + rough * 0.3 * rng.signed())));
    const wet = wetMix > 0 && rng.next() < wetMix;
    const pool = wet && o.wetSeconds.length ? o.wetSeconds : o.mainSeconds.length ? o.mainSeconds : o.wetSeconds;
    const which = Math.min(pool.length - 1, Math.floor(rng.next() * pool.length));
    const src = pool === o.wetSeconds ? o.mainSeconds.length + which : which;
    const srcSeconds = Math.max(0.05, pool[which]!);
    const span = Math.max(0, 1 - (dur * 1.5) / srcSeconds);
    // Scan through the source with the output (keeps a real fart's evolution), plus jitter.
    const pos = Math.min(span, Math.max(0, (0.05 + 0.9 * u) * span + rough * 0.15 * rng.signed()));
    const semis = shift + bendAt(p, u) + rough * 1.5 * rng.signed();
    grains.push({
      t: Math.max(0, t), dur, src, pos, rate: tape * Math.pow(2, semis / 12),
      gain: 1 - 0.5 * rough * rng.next(),
    });
  }
  return grains;
}

/** Overall envelope of a texture at t (attack, a slight sag, the tail). */
function envelopeAt(t: number, length: number, p: SynthParams): number {
  const attack = p.attack === undefined ? Math.min(0.012, length * 0.1) : Math.min(length * 0.6, 0.002 + 0.3 * p.attack * p.attack);
  const release = p.tail === undefined ? Math.max(0.04, length * 0.22) : Math.max(0.01, length * (0.04 + 0.6 * p.tail));
  const s = (a: number, b: number, x: number): number => {
    const v = Math.min(1, Math.max(0, (x - a) / Math.max(1e-6, b - a)));
    return v * v * (3 - 2 * v);
  };
  return s(0, attack, t) * (1 - 0.3 * (t / length)) * (1 - s(length - release, length, t));
}

/** Renders a texture (normalized to 0.9 × volume). `main` / `wet`: the loaded pool, in `texturePool` order. */
export function renderTexture(base: TextureBase, p: SynthParams, seed: number, sampleRate: number, main: readonly PcmSource[], wet: readonly PcmSource[]): Float32Array {
  const length = p.length / (p.speed ?? 1);
  const n = Math.max(1, Math.round(length * sampleRate));
  const out = new Float32Array(n);
  const sources = [...main, ...wet];
  const grains = planGrains({
    length, params: p, base, seed,
    mainSeconds: main.map((s) => s.samples.length / s.sampleRate),
    wetSeconds: wet.map((s) => s.samples.length / s.sampleRate),
  });
  for (const g of grains) {
    const src = sources[g.src];
    if (!src) continue;
    const start = Math.round(g.t * sampleRate);
    const len = Math.max(2, Math.round(g.dur * sampleRate));
    const step = g.rate * (src.sampleRate / sampleRate);
    let pos = g.pos * src.samples.length;
    for (let j = 0; j < len && start + j < n; j++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * j) / (len - 1));
      out[start + j] = out[start + j]! + readCubic(src.samples, pos) * w * g.gain;
      pos += step;
    }
  }
  for (let i = 0; i < n; i++) out[i] = out[i]! * envelopeAt(i / sampleRate, length, p);
  normalize(out, 0.9 * p.volume);
  declick(out, sampleRate, 0.002);
  return out;
}
