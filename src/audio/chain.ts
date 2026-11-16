// Chained sounds (SPEC §24.2, SND1): up to four synth parts played in sequence, each with its own settings and a gap
// before it ("pfft… brrrap… squeak"). The first part is the source's own `params`; `chain` holds the parts after it.
// A part's echo tail may ring into the next part. Pure: layout and mixing only (rendering is presets.ts).
import { cleanSynthParams, type SynthParams } from './synth.ts';

export interface ChainPart {
  params: SynthParams;
  /** Seconds of silence before this part (after the previous part's dry end). */
  gap: number;
}

/** Parts in a chain, the first included. */
export const MAX_CHAIN_PARTS = 4;
export const MAX_GAP = 2;

/** The seed of part `index` (the first part keeps the source seed, so a one-part sound is unchanged). */
export const chainPartSeed = (seed: number, index: number): number => (index === 0 ? seed : (seed + 7919 * index) % 2147483647);

/** Clean parts after the first (at most 3), or undefined for a single sound. */
export function cleanChain(chain: readonly ChainPart[] | undefined): ChainPart[] | undefined {
  if (!chain?.length) return undefined;
  const parts = chain.slice(0, MAX_CHAIN_PARTS - 1).map((p) => ({
    params: cleanSynthParams(p.params),
    gap: Math.round(Math.min(MAX_GAP, Math.max(0, Number.isFinite(p.gap) ? p.gap : 0)) * 1e6) / 1e6,
  }));
  return parts.length ? parts : undefined;
}

export interface PartSpan {
  params: SynthParams;
  seed: number;
  /** Seconds from the sound's start. */
  start: number;
  /** Seconds of the dry part (its echo may ring longer). */
  dry: number;
  /** Seconds with the echo tail. */
  full: number;
}

/**
 * Where each part plays (pure). `dryOf` and `tailOf` give a part's dry length and echo tail (they depend on the
 * generator, presets.ts).
 */
export function chainLayout(first: SynthParams, chain: readonly ChainPart[] | undefined, seed: number,
  dryOf: (p: SynthParams) => number, tailOf: (p: SynthParams) => number): PartSpan[] {
  const parts: ChainPart[] = [{ params: first, gap: 0 }, ...(cleanChain(chain) ?? [])];
  const spans: PartSpan[] = [];
  let t = 0;
  parts.forEach((part, i) => {
    if (i > 0) t += part.gap;
    const dry = dryOf(part.params);
    spans.push({ params: part.params, seed: chainPartSeed(seed, i), start: t, dry, full: dry + tailOf(part.params) });
    t += dry;
  });
  return spans;
}

/** Seconds of a laid-out chain (the latest end, echo included). */
export const chainSeconds = (spans: readonly PartSpan[]): number => Math.max(0, ...spans.map((s) => s.start + s.full));

/** Mixes rendered parts at their sample offsets (summed; a peak over 0.99 is scaled down). */
export function mixParts(parts: ReadonlyArray<{ samples: Float32Array; offset: number }>): Float32Array {
  const n = Math.max(1, ...parts.map((p) => p.offset + p.samples.length));
  const out = new Float32Array(n);
  for (const { samples, offset } of parts) for (let i = 0; i < samples.length; i++) out[offset + i] = out[offset + i]! + samples[i]!;
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i]!));
  if (peak > 0.99) for (let i = 0; i < n; i++) out[i] = (out[i]! * 0.99) / peak;
  return out;
}
