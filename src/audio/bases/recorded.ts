// Sample bases (SPEC §24.4, SND2): a real recording from the library or an imported file / microphone take, with the
// shared controls on top: trim, pitch shift and bend as variable-rate resampling (cubic), speed with the pitch kept
// (WSOLA to the target length) or tape style, attack and tail fades. Plain JS, deterministic. Pure.
import { normalize, declick } from '../dsp.ts';
import type { SynthParams } from '../synth.ts';
import { wsola } from '../timeStretch.ts';
import { type FileBase, type RecordingBase, sampleDryLength, sampleRateAt } from './types.ts';

/** Mono samples at their own rate (a library WAV or a decoded file). */
export interface PcmSource {
  samples: Float32Array;
  sampleRate: number;
}

/** Cubic Hermite read at a fractional index (0 outside). */
export function readCubic(x: Float32Array, pos: number): number {
  const i0 = Math.floor(pos);
  const f = pos - i0;
  const at = (i: number): number => (i >= 0 && i < x.length ? x[i]! : 0);
  const y0 = at(i0 - 1);
  const y1 = at(i0);
  const y2 = at(i0 + 1);
  const y3 = at(i0 + 2);
  const c1 = 0.5 * (y2 - y0);
  const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
  const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
  return ((c3 * f + c2) * f + c1) * f + y1;
}

/** `n` samples: the input fitted (cut or padded with silence; a cut end gets a 10 ms fade). */
export function fitLength(x: Float32Array, n: number, sampleRate: number): Float32Array {
  if (x.length === n) return x;
  const out = new Float32Array(Math.max(1, n));
  out.set(x.subarray(0, out.length));
  if (x.length > out.length) {
    const f = Math.min(out.length, Math.round(0.01 * sampleRate));
    for (let i = 0; i < f; i++) out[out.length - 1 - i] = out[out.length - 1 - i]! * (i / f);
  }
  return out;
}

/** Attack (fade-in 2–300 ms) and tail (fade-out over 4–64 % of the length), only when set. */
export function shapeEnds(x: Float32Array, p: SynthParams, sampleRate: number): void {
  if (p.attack !== undefined) {
    const a = Math.min(x.length, Math.round((0.002 + 0.3 * p.attack * p.attack) * sampleRate));
    for (let i = 0; i < a; i++) x[i] = x[i]! * Math.sin((0.5 * Math.PI * i) / a);
  }
  if (p.tail !== undefined) {
    const r = Math.min(x.length, Math.round(x.length * (0.04 + 0.6 * p.tail)));
    for (let i = 0; i < r; i++) {
      const t = i / r;
      x[x.length - 1 - i] = x[x.length - 1 - i]! * t * t * (3 - 2 * t);
    }
  }
}

/** The trimmed part of a sample base's source. */
export function trimmed(pcm: PcmSource, base: Pick<RecordingBase | FileBase, 'trimStart' | 'trimEnd'>): Float32Array {
  const a = Math.min(pcm.samples.length - 1, Math.max(0, Math.round((base.trimStart ?? 0) * pcm.sampleRate)));
  const b = Math.max(a + 1, pcm.samples.length - Math.round((base.trimEnd ?? 0) * pcm.sampleRate));
  return pcm.samples.subarray(a, b);
}

/** Variable-rate resampling: `rateAt(u)` input seconds per output second at u (0–1 through the input). */
export function varispeed(x: Float32Array, inRate: number, outRate: number, rateAt: (u: number) => number): Float32Array {
  const ratio = inRate / outRate;
  const chunks: number[] = [];
  let pos = 0;
  const cap = x.length * 8 + 16;
  while (pos < x.length && chunks.length < cap) {
    chunks.push(readCubic(x, pos));
    pos += Math.max(0.05, rateAt(pos / x.length)) * ratio;
  }
  return Float32Array.from(chunks);
}

/**
 * Renders a sample base dry at `sampleRate` (normalized to 0.9 × volume): `seconds` is the declared length of the
 * trimmed source (the stored duration minus the trims; the output is fitted to it so clip lengths stay pure).
 */
export function renderSampleBase(pcm: PcmSource, base: RecordingBase | FileBase, p: SynthParams, sampleRate: number, seconds?: number): Float32Array {
  const x = trimmed(pcm, base);
  const srcSeconds = seconds ?? x.length / pcm.sampleRate;
  const target = Math.max(1, Math.round(sampleDryLength(srcSeconds, p) * sampleRate));
  let y = varispeed(x, pcm.sampleRate, sampleRate, (u) => sampleRateAt(p, u));
  if (p.keepPitch !== false) {
    // Pitch kept: the varispeed changed the length by the pitch; WSOLA brings it to the trimmed length / speed.
    const natural = Math.round((x.length / pcm.sampleRate) * sampleRate / (p.speed ?? 1));
    if (Math.abs(y.length - natural) > 2) y = wsola(y, natural / y.length, sampleRate);
  }
  const out = fitLength(y, target, sampleRate);
  shapeEnds(out, p, sampleRate);
  normalize(out, 0.9 * p.volume);
  declick(out, sampleRate, 0.002);
  return out;
}
