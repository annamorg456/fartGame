// Audio clips (SPEC §24, §26.1, P3): pure helpers for the global Audio row. A clip plays its source from `trimIn`
// to `duration − trimOut`, starting at `start` on the timeline, with linear fades inside that window and a volume.
// Lengths come from the document alone (synth params, or the duration recorded when a file was imported), so the
// row draws without decoding anything.
import { type AudioClip, type AudioSource, type SceneEvent, snapToFrame, type TimelineDoc } from '../animation/timeline/model.ts';
import type { ImportedFile } from '../document/types.ts';
import { cleanBase } from './bases/types.ts';
import { cleanChain } from './chain.ts';
import { cleanFileEdits, editedDuration } from './effects.ts';
import type { MySound } from './groups.ts';
import { soundPreset, synthDuration, synthSource } from './presets.ts';
import { cleanTalk } from './voice.ts';
import { cleanSynthParams } from './synth.ts';

type Imports = Readonly<Record<string, ImportedFile>> | undefined;

export const MAX_VOLUME = 2;
/** Shortest clip after trimming (seconds). */
export const MIN_CLIP = 0.02;

/** Seconds of the untrimmed source, or null when an imported file is missing from the document. */
export function sourceDuration(source: AudioSource, imports: Imports): number | null {
  if (source.type === 'synth') return synthDuration(source);
  const d = imports?.[source.assetId]?.duration;
  return d === undefined ? null : editedDuration(d, source.edits);
}

/** Seconds the clip plays (after trimming). Missing files count as 1 s so the clip stays visible. */
export function clipLength(clip: AudioClip, imports: Imports): number {
  const d = sourceDuration(clip.source, imports) ?? 1;
  return Math.max(MIN_CLIP, d - clip.trimIn - clip.trimOut);
}

export const clipEnd = (clip: AudioClip, imports: Imports): number => clip.start + clipLength(clip, imports);

/** Label for the row and the inspector (SND1: the my sound or group pick it came from, when known). */
export function clipLabel(clip: AudioClip, imports: Imports, sounds?: Readonly<Record<string, MySound>>): string {
  const mine = clip.soundId ? sounds?.[clip.soundId] : undefined;
  if (mine) return mine.name;
  if (clip.soundId?.startsWith('custom.')) return 'Custom sound';
  if (clip.source.type === 'synth') {
    const label = soundPreset(clip.source.preset)?.label ?? clip.source.preset;
    return clip.source.chain?.length ? `${label} +${clip.source.chain.length}` : label;
  }
  return imports?.[clip.source.assetId]?.name ?? 'Missing file';
}

/** Gain at `local` seconds into the trimmed clip: volume × fade in × fade out (linear). */
export function clipGainAt(clip: AudioClip, local: number, length: number): number {
  if (local < 0 || local > length) return 0;
  let g = clip.volume;
  if (clip.fadeIn > 0 && local < clip.fadeIn) g *= local / clip.fadeIn;
  if (clip.fadeOut > 0 && local > length - clip.fadeOut) g *= (length - local) / clip.fadeOut;
  return Math.max(0, g);
}

export type AudioClipPatch = Partial<Pick<AudioClip, 'start' | 'trimIn' | 'trimOut' | 'volume' | 'fadeIn' | 'fadeOut' | 'timeBase' | 'source' | 'soundId'>>;

const num = (v: number | undefined, fallback: number): number => (v === undefined || !Number.isFinite(v) ? fallback : v);

export function cleanSource(source: AudioSource): AudioSource {
  if (source.type === 'file') {
    const edits = cleanFileEdits(source.edits);
    return edits ? { type: 'file', assetId: source.assetId, edits } : { type: 'file', assetId: source.assetId };
  }
  const out: AudioSource = { type: 'synth', preset: source.preset, params: cleanSynthParams(source.params), seed: Math.floor(Math.abs(num(source.seed, 0))) % 2 ** 31 };
  const chain = cleanChain(source.chain);
  if (chain) out.chain = chain;
  const base = cleanBase(source.base);
  if (base) out.base = base;
  return out;
}

/**
 * A clean clip from a patch over a base (pure): the start snaps to frames inside [0, duration], trims keep at least
 * MIN_CLIP of the source, fades fit inside the clip, volume 0–2.
 */
export function cleanClip(base: AudioClip, patch: AudioClipPatch, o: { fps: number; duration: number; imports: Imports }): AudioClip {
  const source = cleanSource(patch.source ?? base.source);
  const total = sourceDuration(source, o.imports) ?? 1;
  const trimIn = Math.min(Math.max(0, num(patch.trimIn, base.trimIn)), Math.max(0, total - MIN_CLIP));
  const trimOut = Math.min(Math.max(0, num(patch.trimOut, base.trimOut)), Math.max(0, total - trimIn - MIN_CLIP));
  const length = Math.max(MIN_CLIP, total - trimIn - trimOut);
  const fadeIn = Math.min(Math.max(0, num(patch.fadeIn, base.fadeIn)), length);
  const fadeOut = Math.min(Math.max(0, num(patch.fadeOut, base.fadeOut)), length - fadeIn);
  const next: AudioClip = {
    id: base.id,
    source,
    start: snapToFrame(Math.min(Math.max(0, num(patch.start, base.start)), o.duration), o.fps),
    trimIn: round(trimIn),
    trimOut: round(trimOut),
    volume: round(Math.min(MAX_VOLUME, Math.max(0, num(patch.volume, base.volume)))),
    fadeIn: round(fadeIn),
    fadeOut: round(fadeOut),
    timeBase: (patch.timeBase ?? base.timeBase) === 'output' ? 'output' : 'scene',
  };
  if (base.linkedEventId) next.linkedEventId = base.linkedEventId;
  // P6: kept as is; the key check tells whether the sound was edited since it was shaped.
  if (base.shapeFollow) next.shapeFollow = { base: cleanSource(base.shapeFollow.base), volume: base.shapeFollow.volume, key: base.shapeFollow.key };
  const soundId = 'soundId' in patch ? patch.soundId : base.soundId;
  if (soundId) next.soundId = soundId;
  // V1: voice lines keep their talk settings and always follow scene time.
  if (base.talk) {
    next.talk = cleanTalk(base.talk);
    next.timeBase = 'scene';
  }
  return next;
}

const round = (v: number): number => Math.round(v * 1e6) / 1e6;

/** A synth clip of a preset at `t` (scene time base). */
export function createSynthClip(id: string, presetId: string, t: number, seed: number, linkedEventId?: string): AudioClip {
  const clip: AudioClip = {
    id, source: synthSource(presetId, seed), start: Math.max(0, t), trimIn: 0, trimOut: 0, volume: 1, fadeIn: 0, fadeOut: 0, timeBase: 'scene',
  };
  if (linkedEventId) clip.linkedEventId = linkedEventId;
  return clip;
}

/** A clip of an imported file at `t`. Music-length files (over 10 s) follow output time and get short fades. */
export function createFileClip(id: string, file: ImportedFile, t: number): AudioClip {
  const long = file.duration > 10;
  return {
    id, source: { type: 'file', assetId: file.id }, start: Math.max(0, t), trimIn: 0, trimOut: 0, volume: 1,
    fadeIn: long ? 0.5 : 0, fadeOut: long ? 0.5 : 0, timeBase: long ? 'output' : 'scene',
  };
}

/**
 * Packs clips into sub-lanes so overlapping clips sit on separate lines (first fit, in start order). Returns the
 * lane of every clip id and the number of lanes (at least 1).
 */
export function packLanes(clips: readonly AudioClip[], imports: Imports): { lanes: Map<string, number>; count: number } {
  const ends: number[] = [];
  const lanes = new Map<string, number>();
  const sorted = [...clips].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  for (const clip of sorted) {
    let lane = ends.findIndex((end) => end <= clip.start + 1e-6);
    if (lane < 0) {
      lane = ends.length;
      ends.push(0);
    }
    ends[lane] = clipEnd(clip, imports);
    lanes.set(clip.id, lane);
  }
  return { lanes, count: Math.max(1, ends.length) };
}

/** Clips that sound at scene time `t`. */
export const clipsAt = (clips: readonly AudioClip[], t: number, imports: Imports): AudioClip[] =>
  clips.filter((c) => t >= c.start && t < clipEnd(c, imports));

/**
 * Keeps event links consistent (pure on plain data or an Immer draft; writes only what changed): a linked clip whose
 * event is gone is removed with it, and an event whose linked clip is gone forgets the link.
 */
export function reconcileAudioLinks(timeline: TimelineDoc): void {
  const events = new Map<string, SceneEvent>();
  for (const tracks of Object.values(timeline.tracks)) for (const e of tracks.events ?? []) events.set(e.id, e);
  if (timeline.audio.some((c) => c.linkedEventId && !events.has(c.linkedEventId))) {
    timeline.audio = timeline.audio.filter((c) => !c.linkedEventId || events.has(c.linkedEventId));
  }
  const clips = new Set(timeline.audio.map((c) => c.id));
  for (const e of events.values()) if (e.linkedAudioId && !clips.has(e.linkedAudioId)) delete e.linkedAudioId;
}
