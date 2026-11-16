// Sound bases (SPEC §24.4, SND2): how a fart is generated before the shared controls. Absent = `cartoon` (the P3/SND1
// synth, bit-identical). `recording` plays one real recording (by id, or picked from a category by the seed),
// `texture` builds any length from grains of a category's recordings, `physical` models the valve, `file` plays an
// imported file or a microphone take. The shared controls (length, pitch, bend, speed + keepPitch, attack, tail,
// muffle, room, surface, volume) stay in `SynthParams`, so switching the base keeps them. Pure.
import { type FartCategory, isFartCategory, type RecordingCategory } from './catalog.ts';
import { isLibraryCategory } from '../library/catalog.ts';
import type { SynthParams } from '../synth.ts';

export const BASE_KINDS = ['recording', 'texture', 'physical', 'cartoon', 'file'] as const;
export type BaseKind = (typeof BASE_KINDS)[number];

export const BASE_LABELS: Readonly<Record<BaseKind, string>> = {
  recording: 'Real recording', texture: 'Real texture', physical: 'Physical model', cartoon: 'Cartoon synth', file: 'My recordings',
};

export interface RecordingBase {
  kind: 'recording';
  /** A library recording; absent = picked from `category` by the seed. */
  recordingId?: string;
  category?: RecordingCategory;
  /** The recording is the seed's pick from `category` (re-picked when the seed changes). */
  random?: boolean;
  /** Seconds of the whole recording (stored when picked, so clip lengths stay pure from the document). */
  duration?: number;
  /** Seconds cut from the start / end. */
  trimStart?: number;
  trimEnd?: number;
}

export interface TextureBase {
  kind: 'texture';
  category: FartCategory;
  /** 0–1: grains per second (8–60 Hz). */
  flapRate?: number;
  /** 0–1: share of grains taken from wet recordings. */
  wetMix?: number;
  /** 0–1: timing, pitch and level jitter of the grains. */
  roughness?: number;
}

export const PRESSURE_SHAPES = ['steady', 'burst', 'swell', 'fade', 'pulses'] as const;
export type PressureShape = (typeof PRESSURE_SHAPES)[number];

export interface PhysicalBase {
  kind: 'physical';
  /** 0–1: strength (how hard it pushes). */
  pressure?: number;
  /** How the pressure moves over time. */
  shape?: PressureShape;
  /** 0–1: valve tension (the pitch: 35–240 Hz). */
  tension?: number;
  /** 0–1: flap irregularity (jitter, shimmer, stutters). */
  irregularity?: number;
  /** 0–1: toward an open, silent hiss. */
  airiness?: number;
  /** 0–1: wet bubble pops on openings. */
  moisture?: number;
  /** 0–1: body resonance, tight (0) ↔ boomy (1). */
  body?: number;
}

export interface FileBase {
  kind: 'file';
  /** An imported file or a microphone take (`audio.*`, in `SceneDoc.imports`). */
  assetId: string;
  /** Seconds of the whole file (stored when picked). */
  duration?: number;
  trimStart?: number;
  trimEnd?: number;
}

export type SoundBase = RecordingBase | TextureBase | PhysicalBase | FileBase;

export const PHYSICAL_DEFAULTS: Required<Omit<PhysicalBase, 'kind'>> = {
  pressure: 0.7, shape: 'burst', tension: 0.4, irregularity: 0.35, airiness: 0.1, moisture: 0.2, body: 0.5,
};
export const TEXTURE_DEFAULTS = { flapRate: 0.35, wetMix: 0.15, roughness: 0.4 } as const;

const unit = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : undefined);
const secs = (v: unknown, max = 3600): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(max, v) : undefined);
const r6 = (v: number): number => Math.round(v * 1e6) / 1e6;

/** A clean base (clamped, unknown fields dropped), or undefined for the cartoon synth / anything invalid. */
export function cleanBase(b: unknown): SoundBase | undefined {
  if (!b || typeof b !== 'object') return undefined;
  const o = b as Record<string, unknown>;
  const put = <T extends object>(out: T, key: string, value: unknown): void => {
    if (value !== undefined) (out as Record<string, unknown>)[key] = typeof value === 'number' ? r6(value) : value;
  };
  switch (o.kind) {
    case 'recording': {
      const out: RecordingBase = { kind: 'recording' };
      if (typeof o.recordingId === 'string' && o.recordingId) out.recordingId = o.recordingId;
      if (isFartCategory(o.category) || isLibraryCategory(o.category)) out.category = o.category;
      if (!out.recordingId && !out.category) out.category = 'short';
      if (o.random === true || !out.recordingId) out.random = true;
      put(out, 'duration', secs(o.duration, 60));
      put(out, 'trimStart', secs(o.trimStart, 60));
      put(out, 'trimEnd', secs(o.trimEnd, 60));
      return out;
    }
    case 'texture': {
      const out: TextureBase = { kind: 'texture', category: isFartCategory(o.category) ? o.category : 'long' };
      put(out, 'flapRate', unit(o.flapRate));
      put(out, 'wetMix', unit(o.wetMix));
      put(out, 'roughness', unit(o.roughness));
      return out;
    }
    case 'physical': {
      const out: PhysicalBase = { kind: 'physical' };
      for (const k of ['pressure', 'tension', 'irregularity', 'airiness', 'moisture', 'body'] as const) put(out, k, unit(o[k]));
      if (typeof o.shape === 'string' && (PRESSURE_SHAPES as readonly string[]).includes(o.shape)) out.shape = o.shape as PressureShape;
      return out;
    }
    case 'file': {
      if (typeof o.assetId !== 'string' || !o.assetId) return undefined;
      const out: FileBase = { kind: 'file', assetId: o.assetId };
      put(out, 'duration', secs(o.duration, 36_000));
      put(out, 'trimStart', secs(o.trimStart));
      put(out, 'trimEnd', secs(o.trimEnd));
      return out;
    }
    default:
      return undefined;
  }
}

export const baseKind = (base: SoundBase | undefined): BaseKind => base?.kind ?? 'cartoon';

/** Sample bases (recording, file) play a sound of their own length; the others make `length` seconds. */
export const isSampleBase = (base: SoundBase | undefined): base is RecordingBase | FileBase => base?.kind === 'recording' || base?.kind === 'file';

/** Pitch shift in semitones of the sample and texture bases: the shared pitch slider, 0.5 = unchanged (±12). */
export const pitchShift = (p: Pick<SynthParams, 'pitch'>): number => Math.round((Math.min(1, Math.max(0, p.pitch)) - 0.5) * 24 * 1e6) / 1e6;

/** Semitones of the shared bend at u (0–1), or 0 without one (the same curve as the synth's). */
export function bendAt(p: Pick<SynthParams, 'bendStart' | 'bendMid' | 'bendEnd'>, u: number): number {
  if (p.bendStart === undefined && p.bendMid === undefined && p.bendEnd === undefined) return 0;
  const a = p.bendStart ?? 0;
  const b = p.bendEnd ?? 0;
  const m = p.bendMid;
  const s = (e0: number, e1: number, x: number): number => {
    const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };
  if (m === undefined) return a + (b - a) * u;
  return u < 0.5 ? a + (m - a) * s(0, 0.5, u) : m + (b - m) * s(0.5, 1, u);
}

export const hasBend = (p: Pick<SynthParams, 'bendStart' | 'bendMid' | 'bendEnd'>): boolean =>
  p.bendStart !== undefined || p.bendMid !== undefined || p.bendEnd !== undefined;

/** Seconds of a sample base's source after its trims (null when the duration is unknown). */
export function sampleSeconds(base: RecordingBase | FileBase): number | null {
  if (base.duration === undefined) return null;
  return Math.max(0.02, base.duration - (base.trimStart ?? 0) - (base.trimEnd ?? 0));
}

/**
 * Playback rate (input seconds per output second) of a sample base at u (0–1 of the input): pitch shift + bend, and
 * the speed when the pitch follows it (tape).
 */
export function sampleRateAt(p: SynthParams, u: number): number {
  const tape = p.keepPitch === false ? (p.speed ?? 1) : 1;
  return tape * Math.pow(2, (pitchShift(p) + bendAt(p, u)) / 12);
}

/**
 * Seconds a sample base plays (pure): with the pitch kept, the trimmed length / speed; tape style, the integral of the
 * varying rate (bend and shift change the length like a record player).
 */
export function sampleDryLength(seconds: number, p: SynthParams): number {
  if (p.keepPitch !== false) return seconds / (p.speed ?? 1);
  const steps = 256;
  let t = 0;
  for (let i = 0; i < steps; i++) t += 1 / sampleRateAt(p, (i + 0.5) / steps);
  return (seconds * t) / steps;
}

/** The imported file a clip source plays (a file source, or a synth source on the `file` base). */
export function sourceFileId(source: { type: 'synth'; base?: SoundBase } | { type: 'file'; assetId: string }): string | undefined {
  if (source.type === 'file') return source.assetId;
  return source.base?.kind === 'file' ? source.base.assetId : undefined;
}
