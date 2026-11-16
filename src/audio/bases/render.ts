// Rendering a based fart (SPEC §24.4, SND2): which samples a base needs (library recordings, imported files), its dry
// length (pure from the document) and its dry render through a sample provider. The shared effects (surface, muffle,
// room) run after this in presets.ts, exactly as for the cartoon synth. Pure.
import type { SynthParams } from '../synth.ts';
import { pickRecording, type RecordingLibrary, recordingSeconds } from './catalog.ts';
import { renderTexture, texturePool } from './granular.ts';
import { renderPhysical } from './physical.ts';
import { type PcmSource, renderSampleBase } from './recorded.ts';
import { type RecordingBase, sampleDryLength, sampleSeconds, type SoundBase } from './types.ts';

/** Where a render finds its samples (null library = not loaded yet). */
export interface SampleProvider {
  library(): RecordingLibrary | null;
  recording(id: string): PcmSource | undefined;
  file(assetId: string): PcmSource | undefined;
}

export interface SampleNeeds {
  recordings: string[];
  files: string[];
}

/** The library recording a recording base plays (its stored id, or the seeded pick from its category). */
export function resolveRecordingId(base: RecordingBase, seed: number, lib: RecordingLibrary | null): string | null {
  if (base.recordingId) return base.recordingId;
  return pickRecording(lib, base.category ?? 'short', seed)?.id ?? null;
}

/**
 * Stores the recording a random base's seed picks and its duration (so the clip length is known and the render is
 * pure from the document). A chosen recording (not random) is kept.
 */
export function resolveRecordingBase(base: RecordingBase, seed: number, lib: RecordingLibrary | null): RecordingBase {
  if (base.recordingId && !base.random) return base;
  const info = pickRecording(lib, base.category ?? 'short', seed);
  if (!info) return base;
  return { ...base, random: true, recordingId: info.id, duration: Math.round(recordingSeconds(info) * 1e6) / 1e6 };
}

/** A source with a new seed: a random recording base re-picks its recording (and length). */
export function withSeed<T extends { seed: number; base?: SoundBase }>(source: T, seed: number, lib: RecordingLibrary | null): T {
  const next = { ...source, seed };
  if (next.base?.kind === 'recording' && next.base.random) next.base = resolveRecordingBase(next.base, seed, lib);
  return next;
}

/** Samples a base needs before it can render. */
export function sampleNeeds(base: SoundBase | undefined, seed: number, lib: RecordingLibrary | null): SampleNeeds {
  if (!base) return { recordings: [], files: [] };
  switch (base.kind) {
    case 'recording': {
      const id = resolveRecordingId(base, seed, lib);
      return { recordings: id ? [id] : [], files: [] };
    }
    case 'texture': {
      const pool = texturePool(lib, base, seed);
      return { recordings: [...pool.main, ...pool.wet], files: [] };
    }
    case 'file':
      return { recordings: [], files: [base.assetId] };
    default:
      return { recordings: [], files: [] };
  }
}

/** True when a base reads samples (recordings or files), so it waits for them to load. */
export const needsSamples = (base: SoundBase | undefined): boolean => !!base && base.kind !== 'physical';

/** Seconds of a based part before the room's echo (pure: stored durations and the params). */
export function baseDryLength(base: SoundBase, p: SynthParams): number {
  if (base.kind === 'recording' || base.kind === 'file') {
    const seconds = sampleSeconds(base);
    return seconds === null ? p.length / (p.speed ?? 1) : sampleDryLength(seconds, p);
  }
  return p.length / (p.speed ?? 1);
}

/** Silence of the base's length (a missing recording or file never breaks playback). */
const silence = (base: SoundBase, p: SynthParams, sampleRate: number): Float32Array =>
  new Float32Array(Math.max(1, Math.round(baseDryLength(base, p) * sampleRate)));

/** The dry render of a base (normalized to 0.9 × volume); silence when its samples are missing. */
export function renderBase(base: SoundBase, p: SynthParams, seed: number, sampleRate: number, provider: SampleProvider | undefined): Float32Array {
  switch (base.kind) {
    case 'physical':
      return renderPhysical(base, p, seed, sampleRate);
    case 'texture': {
      if (!provider) return silence(base, p, sampleRate);
      const pool = texturePool(provider.library(), base, seed);
      const main = pool.main.map((id) => provider.recording(id)).filter((s): s is PcmSource => !!s);
      const wet = pool.wet.map((id) => provider.recording(id)).filter((s): s is PcmSource => !!s);
      return main.length || wet.length ? renderTexture(base, p, seed, sampleRate, main, wet) : silence(base, p, sampleRate);
    }
    case 'recording': {
      const id = provider ? resolveRecordingId(base, seed, provider.library()) : null;
      const pcm = id ? provider?.recording(id) : undefined;
      return pcm ? renderSampleBase(pcm, base, p, sampleRate, sampleSeconds(base) ?? undefined) : silence(base, p, sampleRate);
    }
    case 'file': {
      const pcm = provider?.file(base.assetId);
      return pcm ? renderSampleBase(pcm, base, p, sampleRate, sampleSeconds(base) ?? undefined) : silence(base, p, sampleRate);
    }
  }
}
