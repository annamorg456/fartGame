// Talking (SPEC §31, V1): what a character's voice lines do to it at scene time t. Pure.
//   - Mouth: the line's mouth curve (audio/voice.ts) at the source time under t, times its fades (not its volume);
//     overlapping lines take the widest opening. It drives `mouth_open` (plus a little `lips_part`) on the face layer.
//   - Head: small additive nods on loud syllables, slow alternating tilts and a slight turn (§31.4), scaled by the
//     line's Nods setting. Characters without a mouth morph also bob the head with the mouth curve (the fallback).
//   - Gesture while talking: an upper-layer `clip.talking` block over the line (derived, never stored), cut around
//     the user's own upper blocks and (follow-up #44) the spans where the body cannot gesture: lying, the box crouch,
//     inside a hollow prop (`blocked`, viewport/life/lifePlan.ts noTalkGestureSpans).
import type { AudioClip, ClipBlock, TimelineLayer } from './timeline/model.ts';

type LayerBlocks = Partial<Record<TimelineLayer, readonly ClipBlock[]>>;
import { ENVELOPE_RATE } from '../audio/envelope.ts';
import { cleanTalk, curveAt, mouthCurve, type TalkPeak, talkPeaks } from '../audio/voice.ts';
import { NO_VISEME, type VisemeFrame, visemeAt, visemeTrack } from '../character/head/visemes.ts';

/** A voice line ready to sample: its curve and peaks over the source, and where it plays. */
export interface TalkLine {
  id: string;
  /** Scene seconds where the trimmed line starts. */
  start: number;
  trimIn: number;
  /** Seconds the trimmed line plays. */
  length: number;
  fadeIn: number;
  fadeOut: number;
  curve: Float32Array;
  peaks: TalkPeak[];
  nods: number;
  seed: number;
  /** QR5: the mouth shapes (frames × 4, lip sync v2) when the line's band energies are known. */
  visemes?: Float32Array;
}

/** Talk at one instant: mouth openness (0–1) and additive head angles in radians. */
export interface TalkFrame {
  mouth: number;
  /** Pitch (positive = chin down), roll (tilt) and yaw (turn). */
  pitch: number;
  roll: number;
  yaw: number;
  /** QR5: the mouth shape of the widest line (fades applied), or null without band energies. */
  visemes: VisemeFrame | null;
  /** QR5: a stressed syllable (0–1, a bump around each talk peak): the brows rise with it. */
  emphasis: number;
}

export const SILENT: Readonly<TalkFrame> = { mouth: 0, pitch: 0, roll: 0, yaw: 0, visemes: null, emphasis: 0 };

/** Nod amplitude at Nods 1 (rad, about 5°), tilt (about 3.5°), turn (about 2.5°); head bob for morph-less heads. */
const NOD = 0.09;
const TILT = 0.06;
const TURN = 0.045;
const BOB = 0.14;

const hash = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

/**
 * A line from a voice clip and its stored envelope; `length` is the trimmed length (clips.ts `clipLength`). QR5: with
 * the stored band energies the line also carries its mouth shapes.
 */
export function talkLine(clip: AudioClip, envelope: Float32Array, length: number, bands?: Float32Array | null): TalkLine {
  const talk = cleanTalk(clip.talk);
  const curve = mouthCurve(envelope, talk);
  return {
    id: clip.id, start: clip.start, trimIn: clip.trimIn, length, fadeIn: clip.fadeIn, fadeOut: clip.fadeOut,
    curve, peaks: talkPeaks(curve), nods: talk.nods, seed: hash(clip.id),
    ...(bands?.length ? { visemes: visemeTrack(bands, curve, ENVELOPE_RATE) } : {}),
  };
}

/** Fade gain at `local` seconds into the trimmed line (volume ignored: a quiet line still moves the mouth). */
function fadeAt(line: TalkLine, local: number): number {
  if (local < 0 || local > line.length) return 0;
  let g = 1;
  if (line.fadeIn > 0 && local < line.fadeIn) g *= local / line.fadeIn;
  if (line.fadeOut > 0 && local > line.length - line.fadeOut) g *= (line.length - local) / line.fadeOut;
  return Math.max(0, g);
}

/** A smooth bump over [−lead, tail] seconds around 0 (raised cosine, peak 1 at 0). */
function bump(dt: number, lead: number, tail: number): number {
  if (dt <= -lead || dt >= tail) return 0;
  const u = dt < 0 ? 1 + dt / lead : 1 - dt / tail;
  return 0.5 - 0.5 * Math.cos(Math.PI * u);
}

/** Seeded value in [−1, 1] per peak index. */
const jitter = (seed: number, i: number): number => ((hash(`${seed}:${i}`) % 2001) / 1000) - 1;

/** The talk of `lines` at scene time t. `bob`: no mouth morph, so the head bobs with the mouth curve. */
export function talkAt(lines: readonly TalkLine[], t: number, bob = false): TalkFrame {
  if (lines.length === 0) return SILENT;
  let mouth = 0;
  let pitch = 0;
  let roll = 0;
  let yaw = 0;
  let visemes: VisemeFrame | null = null;
  let emphasis = 0;
  let widest = -1;
  for (const line of lines) {
    const local = t - line.start;
    if (local < -0.5 || local > line.length + 1) continue;
    const gain = fadeAt(line, local);
    const open = gain > 0 ? curveAt(line.curve, local + line.trimIn, ENVELOPE_RATE) * gain : 0;
    mouth = Math.max(mouth, open);
    if (line.visemes && open > widest) {
      widest = open;
      const v = gain > 0 ? visemeAt(line.visemes, local + line.trimIn, ENVELOPE_RATE) : NO_VISEME;
      visemes = { open: v.open * gain, wide: v.wide * gain, round: v.round * gain, closed: v.closed * gain };
    }
    for (const p of line.peaks) {
      const at = p.t - line.trimIn;
      if (at < 0 || at > line.length) continue;
      const dt = local - at;
      if (dt > -0.2 && dt < 0.45) emphasis = Math.max(emphasis, p.v * fadeAt(line, at) * bump(dt, 0.12, 0.4));
    }
    if (line.nods > 0) {
      for (let i = 0; i < line.peaks.length; i++) {
        const p = line.peaks[i]!;
        const at = p.t - line.trimIn;
        if (at < 0 || at > line.length) continue;
        const dt = local - at;
        if (dt < -0.6 || dt > 1) continue;
        const w = line.nods * p.v * fadeAt(line, at);
        pitch += NOD * w * bump(dt, 0.12, 0.38) * (0.75 + 0.25 * jitter(line.seed, i));
        // Tilts and turns alternate side per syllable and linger longer.
        const side = i % 2 === 0 ? 1 : -1;
        roll += TILT * w * side * bump(dt, 0.25, 0.8) * (0.6 + 0.4 * Math.abs(jitter(line.seed, i + 7919)));
        yaw += TURN * w * jitter(line.seed, i + 104729) * bump(dt, 0.3, 0.9);
      }
    }
    if (bob) pitch += BOB * open;
  }
  const cap = (v: number, m: number): number => Math.max(-m, Math.min(m, v));
  return { mouth: Math.min(1, mouth), pitch: cap(pitch, 0.2), roll: cap(roll, 0.12), yaw: cap(yaw, 0.1), visemes, emphasis: Math.min(1, emphasis) };
}

/** The talking-gesture clip (manifest id) of "gesture while talking". */
export const TALK_GESTURE_CLIP = 'clip.talking';
const GESTURE_BLEND = 0.35;
const MIN_GESTURE = 0.6;

/** Spans of [a, b] not covered by `busy` (sorted output). */
function freeSpans(a: number, b: number, busy: ReadonlyArray<readonly [number, number]>): Array<[number, number]> {
  let spans: Array<[number, number]> = [[a, b]];
  for (const [s, e] of busy) {
    spans = spans.flatMap(([x, y]): Array<[number, number]> => {
      if (e <= x || s >= y) return [[x, y]];
      const out: Array<[number, number]> = [];
      if (s > x) out.push([x, s]);
      if (e < y) out.push([e, y]);
      return out;
    });
  }
  return spans;
}

/**
 * Derived upper-layer blocks for the lines with "gesture while talking" on (`lengthOf` gives a line's trimmed length),
 * kept out of the user's own upper blocks and the `blocked` spans (lying, crouched or boxed: no arm-waving gestures).
 * Ids start with `talk:` (never stored).
 */
export function talkGestureBlocks(voice: readonly AudioClip[] | undefined, upper: readonly ClipBlock[] | undefined,
  lengthOf: (clip: AudioClip) => number, blocked: ReadonlyArray<readonly [number, number]> = []): ClipBlock[] {
  const busy = [...(upper ?? []).filter((b) => !b.id.startsWith('talk:')).map((b) => [b.start, b.start + b.length] as const), ...blocked];
  const out: ClipBlock[] = [];
  for (const clip of voice ?? []) {
    if (!clip.talk?.gesture) continue;
    const spans = freeSpans(clip.start, clip.start + lengthOf(clip), busy);
    spans.forEach(([a, b], i) => {
      if (b - a < MIN_GESTURE) return;
      const blend = Math.min(GESTURE_BLEND, (b - a) / 3);
      out.push({
        id: `talk:${clip.id}:${i}`, clipId: TALK_GESTURE_CLIP, start: a, length: b - a, speed: 1,
        offset: (hash(clip.id) % 1000) / 1000 * 2, weight: 0.85, blendIn: blend, blendOut: blend, loop: true,
      });
    });
  }
  return out;
}

/** Layer blocks with the derived gesture blocks added to the upper layer (the same object when there are none). */
export function withTalkGestures(layers: LayerBlocks | null | undefined, voice: readonly AudioClip[] | undefined,
  lengthOf: (clip: AudioClip) => number, blocked: ReadonlyArray<readonly [number, number]> = []): LayerBlocks | null | undefined {
  if (!voice?.some((c) => c.talk?.gesture)) return layers;
  const gestures = talkGestureBlocks(voice, layers?.upper, lengthOf, blocked);
  if (gestures.length === 0) return layers;
  const upper = [...(layers?.upper ?? []), ...gestures].sort((a, b) => a.start - b.start);
  return { ...(layers ?? {}), upper };
}
