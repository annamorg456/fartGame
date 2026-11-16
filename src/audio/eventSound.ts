// The linked sound follows the fart's shape (P6, SPEC §22.6): length from the duration, volume from the strength, pitch
// slightly lower for bigger sizes, sputter from the sputter curve. A group's pick (SND1) is adjusted the same way on
// top of the pick. The clip remembers the sound it was shaped from (`shapeFollow.base`) and a key of what the shape
// made; once the user edits the clip's sound or volume, the key no longer matches and the clip stops following. Pure.
import type { AudioClip, AudioSource } from '../animation/timeline/model.ts';
import { type FartShape, sanitizeShape } from '../particles/shape.ts';
import { cleanSource, MAX_VOLUME } from './clips.ts';
import { cleanSynthParams } from './synth.ts';

/** How much lower (0–1 pitch units) per doubling of the size. */
const PITCH_PER_OCTAVE = 0.1;
const LENGTH_RANGE = [0.1, 8] as const;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const round = (v: number): number => Math.round(v * 1e6) / 1e6;

/** Volume factor of a strength: 0.3 (it oozes out) … 1 (neutral) … 2.4 (capped by the clip's 2). */
export const strengthGain = (strength: number): number => 0.3 + 0.7 * Math.max(0, strength);

/** A sound shaped by a fart shape (file sources keep their sound: only the clip volume follows). */
export function shapeSource(source: AudioSource, raw: Partial<FartShape> | undefined): AudioSource {
  if (source.type !== 'synth') return source;
  const shape = sanitizeShape(raw);
  const params = { ...source.params };
  if (shape.duration !== undefined) params.length = clamp(shape.duration, LENGTH_RANGE[0], LENGTH_RANGE[1]);
  if (shape.size !== undefined) params.pitch = clamp(params.pitch - PITCH_PER_OCTAVE * Math.log2(shape.size), 0, 1);
  if (shape.curve === 'sputter') {
    params.sputter = Math.max(params.sputter, 0.85);
    params.flapRate = clamp(((shape.sputterRate ?? 4) - 0.5) / 11.5, 0, 1);
  }
  return { ...source, params: cleanSynthParams(params) };
}

export function shapeVolume(volume: number, raw: Partial<FartShape> | undefined): number {
  const shape = sanitizeShape(raw);
  return clamp(volume * strengthGain(shape.strength ?? 1), 0, MAX_VOLUME);
}

/** What a clip sounds like, normalized as the clip commands store it (the "not edited" check). */
export function clipSoundKey(clip: Pick<AudioClip, 'source' | 'volume'>): string {
  return JSON.stringify([cleanSource(clip.source), round(clamp(clip.volume, 0, MAX_VOLUME))]);
}

/**
 * The linked clip for a shape, or null when the user edited its sound (it no longer follows). A clip shaped before
 * keeps its base; one never shaped (older projects, new markers) takes its current sound as the base.
 */
export function followShape(clip: AudioClip, shape: Partial<FartShape> | undefined): AudioClip | null {
  const follow = clip.shapeFollow;
  if (follow && clipSoundKey(clip) !== follow.key) return null;
  const base = follow ? { source: follow.base, volume: follow.volume } : { source: clip.source, volume: clip.volume };
  const next: AudioClip = { ...clip, source: shapeSource(base.source, shape), volume: shapeVolume(base.volume, shape) };
  next.shapeFollow = { base: base.source, volume: base.volume, key: clipSoundKey(next) };
  return next;
}

/** A new sound from a group pick (SND1 reroll): it becomes the base, shaped like the rest. */
export function rebaseShape(clip: AudioClip, source: AudioSource, shape: Partial<FartShape> | undefined): AudioClip {
  const volume = clip.shapeFollow?.volume ?? clip.volume;
  const next: AudioClip = { ...clip, source: shapeSource(source, shape), volume: shapeVolume(volume, shape) };
  next.shapeFollow = { base: source, volume, key: clipSoundKey(next) };
  return next;
}
