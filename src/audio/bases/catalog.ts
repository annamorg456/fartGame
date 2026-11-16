// The fart recording library (SPEC §24.4, SND2): categories, measured features, the category rules and the library
// file the `fart-sounds` pipeline stage writes (`public/assets/sounds/farts/library.json`). Pure: shared by the
// pipeline (categorizing) and the app (picking, the recording list, the granular texture).
// Follow-up #38: the recorded sound library (voices, foley, ambiences; src/audio/library/catalog.ts) loads into the
// same store with its own categories, so a fart category never picks one of its recordings.
import { type LibraryCategory, libraryCategory, type LibrarySoundKind, type VoiceSex } from '../library/catalog.ts';

export const FART_CATEGORIES = ['short', 'long', 'wet', 'squeaky', 'airy', 'deep', 'flappy', 'multi', 'cushion'] as const;
export type FartCategory = (typeof FART_CATEGORIES)[number];

export const CATEGORY_LABELS: Readonly<Record<FartCategory, string>> = {
  short: 'Short pop', long: 'Long', wet: 'Wet', squeaky: 'Squeaky', airy: 'Airy / silent', deep: 'Deep / rumbly', flappy: 'Flappy',
  multi: 'Multi-part', cushion: 'Cushion',
};

export const isFartCategory = (v: unknown): v is FartCategory => typeof v === 'string' && (FART_CATEGORIES as readonly string[]).includes(v);

/** A fart category or (follow-up #38) a sound library category. */
export type RecordingCategory = FartCategory | LibraryCategory;

/** The label of a fart or sound library category. */
export const recordingCategoryLabel = (c: RecordingCategory): string => (isFartCategory(c) ? CATEGORY_LABELS[c] : libraryCategory(c)?.label ?? c);

/** Measured features of one recording (analysis.ts). */
export interface RecordingFeatures {
  /** Seconds. */
  duration: number;
  /** Energy-weighted spectral centroid, Hz. */
  centroid: number;
  /** 0–1: spectral flatness (1 = pure noise, 0 = a clean tone). */
  noiseRatio: number;
  /** Onsets (sputter flaps, separate bursts) per second. */
  onsetRate: number;
  /** High-band (> 2.5 kHz) clicks per second: wet crackle. */
  transients: number;
  /** Median voiced pitch in Hz (0 = mostly unvoiced). */
  f0: number;
  /** 0–1: share of active frames that are voiced. */
  voiced: number;
  /** 0–1: share of the energy below 150 Hz. */
  lowRatio: number;
  /** Separate bursts (gaps over 120 ms). */
  parts: number;
}

export interface RecordingSource {
  site: 'Freesound';
  /** The Freesound sound id. */
  id: number;
  title: string;
  author: string;
  /** The sound page (license verified there). */
  url: string;
  license: 'CC0-1.0' | 'CC-BY-4.0';
}

export interface RecordingInfo {
  /** `fs<sound id>` or `fs<sound id>-<n>` when one upload was split into several farts. */
  id: string;
  /** Path under public/assets (16-bit mono WAV). */
  file: string;
  /** The main category (shown in the list). */
  category: RecordingCategory;
  /** Every category it belongs to (the main one first): pickers and textures use these. */
  tags: RecordingCategory[];
  /** Follow-up #38 (sound library only): voice, foley or ambience. */
  kind?: LibrarySoundKind;
  /** Follow-up #38: the voice's sex (voices recorded by one sex). */
  sex?: VoiceSex;
  /** Follow-up #38: a seamless loop (ambiences, sleep breathing). */
  loop?: boolean;
  features: RecordingFeatures;
  sampleRate: number;
  /** Sample frames in the file. */
  frames: number;
  source: RecordingSource;
}

export interface RecordingLibrary {
  $comment?: string;
  version: 1;
  recordings: RecordingInfo[];
}

/** Thresholds of the category rules (tuned on the measured library; see `categorize`). */
export const CATEGORY_RULES = {
  shortMax: 0.7,
  longMin: 1.6,
  squeakyF0: 230,
  squeakyCentroid: 1100,
  deepF0: 95,
  deepLow: 0.4,
  airyNoise: 0.12,
  airyVoiced: 0.3,
  wetTransients: 9,
  flappyOnsets: 6,
  multiParts: 2,
} as const;

/** Main category priority (the first matching tag wins). */
const PRIORITY: readonly FartCategory[] = ['cushion', 'multi', 'airy', 'squeaky', 'wet', 'deep', 'flappy', 'long', 'short'];

/**
 * Categories from measured features (pure). `cushion` comes from the source (whoopee cushion uploads), not from the
 * features. Returns every matching category, the main one first; never empty (duration decides as a fallback).
 */
export function categorize(f: RecordingFeatures, cushion = false): FartCategory[] {
  const r = CATEGORY_RULES;
  const tags = new Set<FartCategory>();
  if (cushion) tags.add('cushion');
  if (f.parts >= r.multiParts) tags.add('multi');
  if (f.noiseRatio >= r.airyNoise && f.voiced < r.airyVoiced) tags.add('airy');
  if ((f.f0 >= r.squeakyF0 && f.voiced >= 0.3) || (f.centroid >= r.squeakyCentroid && f.voiced >= 0.5 && f.noiseRatio < r.airyNoise)) tags.add('squeaky');
  if (f.transients >= r.wetTransients) tags.add('wet');
  if ((f.f0 > 0 && f.f0 <= r.deepF0 && f.voiced >= 0.3) || f.lowRatio >= r.deepLow) tags.add('deep');
  if (f.onsetRate >= r.flappyOnsets && f.duration >= 0.4) tags.add('flappy');
  if (f.duration >= r.longMin) tags.add('long');
  if (f.duration <= r.shortMax) tags.add('short');
  if (!tags.size) tags.add(f.duration < 1.1 ? 'short' : 'long');
  return PRIORITY.filter((c) => tags.has(c));
}

/** Recordings of a category (by tag), in library order. */
export const recordingsIn = (lib: RecordingLibrary | null, category: RecordingCategory): RecordingInfo[] =>
  lib?.recordings.filter((r) => r.tags.includes(category)) ?? [];

function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** A seeded pick from a category (deterministic for the same library). Null when the category is empty. */
export function pickRecording(lib: RecordingLibrary | null, category: RecordingCategory, seed: number): RecordingInfo | null {
  const pool = recordingsIn(lib, category);
  if (!pool.length) return null;
  const h = Math.imul((Math.floor(Math.abs(seed)) ^ hashString(category)) >>> 0, 0x9e3779b1) >>> 0;
  return pool[h % pool.length]!;
}

/** Seconds of a recording. */
export const recordingSeconds = (r: Pick<RecordingInfo, 'frames' | 'sampleRate'>): number => r.frames / r.sampleRate;

// --- 16-bit PCM WAV (the library's file format: exact, decoded in JS so every browser gets the same samples) ---

/** Encodes mono samples as 16-bit PCM WAV. */
export function encodeWav16(samples: Float32Array, sampleRate: number): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const v = new DataView(bytes.buffer);
  const str = (o: number, s: string): void => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  v.setUint32(4, 36 + samples.length * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    v.setInt16(44 + i * 2, Math.round(s * 32767), true);
  }
  return bytes;
}

/** Decodes a PCM WAV (8/16/24-bit integer or 32-bit float, any channels: mixed to mono). Null when not a WAV. */
export function decodeWav(bytes: Uint8Array): { samples: Float32Array; sampleRate: number } | null {
  if (bytes.length < 44) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number): string => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  let o = 12;
  let format = 0;
  let channels = 1;
  let sampleRate = 0;
  let bits = 16;
  while (o + 8 <= bytes.length) {
    const id = tag(o);
    const size = v.getUint32(o + 4, true);
    const body = o + 8;
    if (id === 'fmt ') {
      format = v.getUint16(body, true);
      channels = v.getUint16(body + 2, true);
      sampleRate = v.getUint32(body + 4, true);
      bits = v.getUint16(body + 14, true);
    } else if (id === 'data') {
      const width = bits / 8;
      const end = Math.min(bytes.length, body + size);
      const frames = Math.floor((end - body) / (width * channels));
      const out = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        let sum = 0;
        for (let c = 0; c < channels; c++) {
          const p = body + (i * channels + c) * width;
          if (format === 3 && bits === 32) sum += v.getFloat32(p, true);
          else if (bits === 16) sum += v.getInt16(p, true) / 32768;
          else if (bits === 24) sum += (((v.getUint8(p + 2) << 24) | (v.getUint8(p + 1) << 16) | (v.getUint8(p) << 8)) >> 8) / 8388608;
          else if (bits === 8) sum += (v.getUint8(p) - 128) / 128;
        }
        out[i] = sum / channels;
      }
      return sampleRate > 0 ? { samples: out, sampleRate } : null;
    }
    o = body + size + (size & 1);
  }
  return null;
}
