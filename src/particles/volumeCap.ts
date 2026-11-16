// QR12 (SPEC §43.12, follow-up #22): the cap on how much of a room one fart cloud can fill. A big cloud at size 1.3,
// strength 1.4 and linger 1.6 fogged the whole living room. The cloud's volume factor is size × push × linger
// (push = 0.5 + 0.5 × strength, as the shaped amount) relative to its preset; its largest puffs are the preset's end
// size times that factor. Above CLOUD_PUFF_CAP metres the factors above 1 shrink together (log-proportionally) until
// the product fits, so the shape's character stays and nothing drops below its preset. Clouds only (puffs): stink
// lines, wind, the wisp and the room fog (a room effect by design) are never capped. Pure.
import type { EmitterParams } from './params.ts';

/** Metres: the largest end puff size a shaped cloud may reach (the big cloud's 1.1 m allows a volume factor of ~1.6). */
export const CLOUD_PUFF_CAP = 1.8;

export interface VolumeShape {
  size?: number;
  strength?: number;
  linger?: number;
}

export interface CloudCap {
  /** The volume factor of the shape (size × push × linger; 1 = the preset). */
  volume: number;
  /** The largest volume factor this preset allows (Infinity when never capped). */
  limit: number;
  /** True when the shape is reduced. */
  capped: boolean;
  /** The shape's size, strength and linger after the cap (unchanged when not capped). */
  size: number;
  strength: number;
  linger: number;
}

const push = (strength: number): number => 0.5 + 0.5 * strength;

/** Pure: the volume factor of a shape (size × push × linger; neutral = 1). */
export function cloudVolume(shape: Readonly<VolumeShape>): number {
  return (shape.size ?? 1) * push(shape.strength ?? 1) * (shape.linger ?? 1);
}

/** Pure: the largest volume factor a preset's params allow (Infinity for effects that are never capped). */
export function volumeLimit(params: Pick<EmitterParams, 'effect' | 'sizeEnd'>): number {
  if (params.effect !== 'puffs') return Infinity;
  return CLOUD_PUFF_CAP / Math.max(1e-3, params.sizeEnd);
}

/** Pure: the cap applied to a shape's size, strength and linger for a preset's params. */
export function capCloud(params: Pick<EmitterParams, 'effect' | 'sizeEnd'>, shape: Readonly<VolumeShape>): CloudCap {
  const size = shape.size ?? 1;
  const strength = shape.strength ?? 1;
  const linger = shape.linger ?? 1;
  const volume = cloudVolume(shape);
  const limit = volumeLimit(params);
  if (!(volume > limit) || limit < 1) return { volume, limit, capped: false, size, strength, linger };
  // Shrink only the factors above 1, each by its share of the excess (in log space): the product lands on the limit.
  const logOf = (f: number): number => (f > 1 ? Math.log(f) : 0);
  const total = logOf(size) + logOf(push(strength)) + logOf(linger);
  const cut = Math.log(volume / limit);
  const shrink = (f: number): number => (total > 0 ? f * Math.exp((-cut * logOf(f)) / total) : f);
  return { volume, limit, capped: true, size: shrink(size), strength: Math.max(0, 2 * shrink(push(strength)) - 1), linger: shrink(linger) };
}
