// Per-character motion variation (ANQ1, SPEC §44.4): two characters playing the same clip never move in sync. From
// the character's seed (seedFromId of the entity, the blink seed):
// - variants: frequent clips have 2–3 library variants (manifest `variantOf`); each character plays one of them;
// - timing: loops and poses play at 1 ± 8 % speed from a seeded start offset, and every clip runs through a gentle
//   time warp (±8 % rate) that keeps its start, its end and the loop point, so one-shots keep their length and events;
// - amplitude: loops and poses scale their motion around the clip's mean pose by 1 ± 10 % per body part (lower body,
//   upper body, head), on the character's own clip clone.
// Everything is a pure function of the seed and the clip time (editor and renders agree).
import { type AnimationClip, Quaternion } from 'three';
import { boneRegion, trackTarget } from '../layers/masks.ts';

export const TIMING_RANGE = 0.08;
export const AMPLITUDE_RANGE = 0.1;
/** Seeded loop start offsets spread over this many seconds (loops wrap). */
const OFFSET_SPAN = 8;

export type BodyPart = 'lower' | 'upper' | 'head';

export interface MotionVariation {
  seed: number;
  /** Playback rate of loops and poses (1 ± TIMING_RANGE). */
  speed: number;
  /** Start offset of loops and poses (seconds). */
  offset: number;
  /** Time warp strength (−TIMING_RANGE … TIMING_RANGE). */
  warp: number;
  /** Motion amplitude around the mean pose per body part (1 ± AMPLITUDE_RANGE). */
  amplitude: Record<BodyPart, number>;
}

export const NO_VARIATION: MotionVariation = { seed: 0, speed: 1, offset: 0, warp: 0, amplitude: { lower: 1, upper: 1, head: 1 } };

/** Integer hash (seed, salt) → [0, 1). */
export function unit(seed: number, salt: number): number {
  let h = (seed ^ Math.imul(salt + 0x9e3779b9, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const signed = (seed: number, salt: number): number => unit(seed, salt) * 2 - 1;

/** The variation of a character seed (seed 0 = none, e.g. thumbnails that want the authored clip). */
export function motionVariation(seed: number): MotionVariation {
  if (seed === 0) return NO_VARIATION;
  return {
    seed,
    speed: 1 + signed(seed, 1) * TIMING_RANGE,
    offset: unit(seed, 2) * OFFSET_SPAN,
    warp: signed(seed, 3) * TIMING_RANGE,
    amplitude: {
      lower: 1 + signed(seed, 4) * AMPLITUDE_RANGE,
      upper: 1 + signed(seed, 5) * AMPLITUDE_RANGE,
      head: 1 + signed(seed, 6) * AMPLITUDE_RANGE,
    },
  };
}

/** Loops and poses vary speed, offset and amplitude; one-shots and overlays keep their timing (warp only). */
export const loopsLike = (kind: string): boolean => kind === 'loop' || kind === 'pose';

/** Speed and start offset of a clip with the variation applied (one-shots unchanged). */
export function variedPlayback(kind: string, speed: number, offset: number, v: MotionVariation): { speed: number; offset: number } {
  return loopsLike(kind) ? { speed: speed * v.speed, offset: offset + v.offset } : { speed, offset };
}

/**
 * Warped clip time: monotonic (rate 1 ± |warp|), with 0 and the duration fixed; loops use a full sine period so the
 * loop point and its rate stay continuous.
 */
export function warpTime(time: number, duration: number, warp: number, loop: boolean): number {
  if (warp === 0 || !(duration > 1e-3)) return time;
  const u = Math.min(1, Math.max(0, time / duration));
  const w = loop ? Math.sin(2 * Math.PI * u) / (2 * Math.PI) : Math.sin(Math.PI * u) / Math.PI;
  return Math.min(duration, Math.max(0, time + warp * duration * w));
}

/** Loop blocks (timeline): the seeded start offset, wrapped and warped. */
export function variedLoopTime(time: number, duration: number, v: MotionVariation): number {
  if (!(duration > 1e-3)) return time;
  const shifted = (((time + v.offset) % duration) + duration) % duration;
  return warpTime(shifted, duration, v.warp, true);
}

interface VariantSource {
  id: string;
  clip?: { variantOf?: string; compatibleBases?: readonly string[] } | undefined;
}

/**
 * The clip and its variants (sorted by id): the choices a character picks from. `postures`: the bases the character
 * takes (follow-up #44); a variant that cannot play over one of them that its main clip can (the doubled-over laugh
 * on a seat) is left out.
 */
export function variantChoices(clipId: string, entries: readonly VariantSource[], postures?: ReadonlySet<string>): string[] {
  const main = postures?.size ? entries.find((e) => e.id === clipId)?.clip?.compatibleBases : undefined;
  const needed = main && postures ? [...postures].filter((p) => main.includes(p)) : [];
  const fits = (e: VariantSource): boolean => needed.every((p) => e.clip?.compatibleBases?.includes(p) ?? true);
  const variants = entries.filter((e) => e.clip?.variantOf === clipId && fits(e)).map((e) => e.id).sort();
  return [clipId, ...variants];
}

/** The variant a character plays (stable per seed and clip; seed 0 = the clip itself). */
export function pickVariant(clipId: string, seed: number, choices: readonly string[]): string {
  if (seed === 0 || choices.length <= 1) return clipId;
  let salt = 7;
  for (let i = 0; i < clipId.length; i++) salt = Math.imul(salt ^ clipId.charCodeAt(i), 16777619) >>> 0;
  return choices[Math.floor(unit(seed, salt) * choices.length)] ?? clipId;
}

const choiceCache = new WeakMap<readonly VariantSource[], Map<string, string[]>>();

/**
 * The variant a character plays from a manifest-like source (`entries` of the asset registry; none: the clip), among
 * the ones that suit the bases it takes (`postures`, variantChoices).
 */
export function variantFor(source: { entries?: readonly VariantSource[] }, clipId: string, seed: number, postures?: ReadonlySet<string>): string {
  const entries = source.entries;
  if (!entries || seed === 0) return clipId;
  let cache = choiceCache.get(entries);
  if (!cache) {
    cache = new Map();
    choiceCache.set(entries, cache);
  }
  const key = postures?.size ? `${clipId}|${[...postures].sort().join(',')}` : clipId;
  let choices = cache.get(key);
  if (!choices) {
    choices = variantChoices(clipId, entries, postures);
    cache.set(key, choices);
  }
  return pickVariant(clipId, seed, choices);
}

interface TimingInfo {
  kind: 'pose' | 'loop' | 'oneshot' | 'overlay';
  duration: number;
  layerHint?: string;
  markers?: unknown;
}

/** A variant plays with the main clip's metadata (seat points, anchors, holds…) and its own length and markers. */
export function variantInfo<T extends TimingInfo>(main: T | undefined, variant: T | undefined): T | null {
  if (!main) return variant ?? null;
  if (!variant || variant === main) return main;
  return { ...main, kind: variant.kind, duration: variant.duration, markers: variant.markers };
}

/**
 * Whether a clip's time is warped: loops and poses, and upper/head one-shots (gestures, reactions). Base one-shots
 * (bed actions, cover clips, transitions) keep their authored timing: blanket grab windows and events are keyed to it.
 */
export function warps(info: Pick<TimingInfo, 'kind' | 'layerHint'> | null | undefined): boolean {
  if (!info) return false;
  if (loopsLike(info.kind)) return true;
  return info.kind === 'oneshot' && (info.layerHint === 'upper' || info.layerHint === 'head');
}

/** Body part of a bone for the amplitude (pelvis and legs: lower; spine, arms, hands: upper; neck, head: head). */
export function bodyPart(bone: string): BodyPart {
  const region = boneRegion(bone);
  if (region === 'upper') return 'upper';
  if (region === 'head') return 'head';
  return 'lower';
}

const MEAN = new Quaternion();
const INV = new Quaternion();
const Q = new Quaternion();

/** Scales a quaternion track's motion around its mean by `a` (values are x, y, z, w per key; in place). */
export function scaleQuaternions(values: Float32Array | number[], a: number): void {
  const n = Math.floor(values.length / 4);
  if (n < 2) return;
  let x = 0;
  let y = 0;
  let z = 0;
  let w = 0;
  const [x0, y0, z0, w0] = [values[0]!, values[1]!, values[2]!, values[3]!];
  for (let i = 0; i < n; i++) {
    const s = values[i * 4]! * x0 + values[i * 4 + 1]! * y0 + values[i * 4 + 2]! * z0 + values[i * 4 + 3]! * w0 < 0 ? -1 : 1;
    x += values[i * 4]! * s;
    y += values[i * 4 + 1]! * s;
    z += values[i * 4 + 2]! * s;
    w += values[i * 4 + 3]! * s;
  }
  MEAN.set(x, y, z, w).normalize();
  INV.copy(MEAN).invert();
  for (let i = 0; i < n; i++) {
    Q.set(values[i * 4]!, values[i * 4 + 1]!, values[i * 4 + 2]!, values[i * 4 + 3]!).premultiply(INV);
    if (Q.w < 0) Q.set(-Q.x, -Q.y, -Q.z, -Q.w);
    const angle = 2 * Math.acos(Math.min(1, Q.w));
    const s = Math.sin(angle / 2);
    if (s > 1e-7) {
      const half = (angle * a) / 2;
      const k = Math.sin(half) / s;
      Q.set(Q.x * k, Q.y * k, Q.z * k, Math.cos(half));
    }
    Q.premultiply(MEAN).normalize();
    values[i * 4] = Q.x;
    values[i * 4 + 1] = Q.y;
    values[i * 4 + 2] = Q.z;
    values[i * 4 + 3] = Q.w;
  }
}

/** Scales a vector track's motion around its mean by `a` (in place). */
export function scaleVectors(values: Float32Array | number[], a: number): void {
  const n = Math.floor(values.length / 3);
  if (n < 2) return;
  const mean = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) mean[c]! += values[i * 3 + c]! / n;
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) values[i * 3 + c] = mean[c]! + (values[i * 3 + c]! - mean[c]!) * a;
}

/** Applies the amplitude variation to a clip the character owns (a clone): rotations and the pelvis position. */
export function varyAmplitude(clip: AnimationClip, v: MotionVariation): AnimationClip {
  for (const track of clip.tracks) {
    const { bone, property } = trackTarget(track.name);
    const a = v.amplitude[bodyPart(bone)];
    if (Math.abs(a - 1) < 1e-4) continue;
    if (property === 'quaternion') scaleQuaternions(track.values, a);
    else if (property === 'position' && bone === 'pelvis') scaleVectors(track.values, a);
  }
  return clip;
}
