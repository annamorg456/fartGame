// QR5 (SPEC §43.5): the expression engine. Face blocks rise along an onset curve (fast, easing out), hold at the apex
// and fade along a slower offset curve (eased at both ends) instead of linear fades; every block gets at least a short
// onset and a longer offset, so keyed expressions never pop. Per character, a seeded asymmetry gives one side a little
// more strength and a few tens of milliseconds of lead, and an intensity scales every preset. The presets' units are
// summed with the single-unit keys; mixing and clamping happen in `faceUnits`. Pure.
import { blockSpans, type Span } from '../../animation/timeline/crossfade.ts';
import type { ClipBlock } from '../../animation/timeline/model.ts';
import { hash3 } from '../../animation/life/noise.ts';
import { presetOf } from './presets.ts';
import { addUnits, FACE_UNITS, type FaceUnit, unitOfClip, unitSide, type UnitWeights } from './units.ts';

/** Shortest onset and offset of a face block (seconds; capped at a third of the block). */
export const ONSET_MIN_S = 0.15;
export const OFFSET_MIN_S = 0.3;

const clamp01 = (v: number): number => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));

/** Onset 0 → 1: a quick rise that eases into the apex (cubic ease-out). */
export function onsetCurve(u: number): number {
  const x = clamp01(u);
  return 1 - (1 - x) ** 3;
}

/** Offset, `v` = the share of the fade still left (1 at its start, 0 at the end): eased at both ends (smoothstep). */
export function offsetCurve(v: number): number {
  const x = clamp01(v);
  return x * x * (3 - 2 * x);
}

/** A span's envelope at t with the onset/apex/offset curves (0 outside it). */
export function faceEnvelope(span: Span, t: number): number {
  if (t < span.start || t >= span.end) return 0;
  const length = span.end - span.start;
  const fadeIn = Math.max(span.fadeIn, Math.min(ONSET_MIN_S, length / 3));
  const fadeOut = Math.max(span.fadeOut, Math.min(OFFSET_MIN_S, length / 3));
  let w = 1;
  if (fadeIn > 1e-6 && t < span.start + fadeIn) w = Math.min(w, onsetCurve((t - span.start) / fadeIn));
  if (fadeOut > 1e-6 && t > span.end - fadeOut) w = Math.min(w, offsetCurve((span.end - t) / fadeOut));
  return w;
}

/** The face blocks at t: preset weights (with their total, 0–1) and single-unit keys. */
export interface FaceLayers {
  presets: Record<string, number>;
  units: UnitWeights;
  total: number;
}

export const NO_FACE: Readonly<FaceLayers> = { presets: {}, units: {}, total: 0 };

/**
 * The Face row's spans: preset blocks crossfade with each other like clip blocks; single-unit keys layer on top of
 * them, each unit crossfading only with its own keys. Cached per block array.
 */
const spanCache = new WeakMap<readonly ClipBlock[], { fps: number; presets: Span[]; units: Span[] }>();
function faceSpans(blocks: readonly ClipBlock[], fps: number): { presets: Span[]; units: Span[] } {
  const hit = spanCache.get(blocks);
  if (hit && hit.fps === fps) return hit;
  const face = blocks.filter((b) => b.clipId.startsWith('face.'));
  const byUnit = new Map<string, ClipBlock[]>();
  for (const b of face) {
    const unit = unitOfClip(b.clipId);
    if (unit) byUnit.set(unit, [...(byUnit.get(unit) ?? []), b]);
  }
  const out = {
    fps,
    presets: blockSpans(face.filter((b) => !unitOfClip(b.clipId)), fps),
    units: [...byUnit.values()].flatMap((list) => blockSpans(list, fps)),
  };
  spanCache.set(blocks, out);
  return out;
}

/** Samples the Face row at t: `face.<preset>` blocks weight presets, `face.unit.<unit>` blocks weight one unit. */
export function faceLayersAt(blocks: readonly ClipBlock[] | undefined, t: number, fps: number): FaceLayers {
  if (!blocks?.length) return NO_FACE;
  const presets: Record<string, number> = {};
  const units: UnitWeights = {};
  let total = 0;
  const spans = faceSpans(blocks, fps);
  for (const span of spans.presets) {
    const w = faceEnvelope(span, t) * clamp01(span.block.weight);
    if (w <= 1e-5) continue;
    const preset = span.block.clipId.slice(5);
    presets[preset] = Math.min(1, (presets[preset] ?? 0) + w);
    total += w;
  }
  for (const span of spans.units) {
    const w = faceEnvelope(span, t) * clamp01(span.block.weight);
    const unit = unitOfClip(span.block.clipId);
    if (w > 1e-5 && unit) units[unit] = (units[unit] ?? 0) + w;
  }
  return { presets, units, total: Math.min(1, total) };
}

/** Per-side strength and lead of a character's expressions. */
export interface Asymmetry {
  gain: { l: number; r: number };
  /** Seconds this side runs behind (the leading side is 0). */
  lag: { l: number; r: number };
}

export const SYMMETRIC: Readonly<Asymmetry> = { gain: { l: 1, r: 1 }, lag: { l: 0, r: 0 } };

/** Seeded asymmetry at `amount` (0–1): up to ±14 % strength and up to 60 ms of lead for one side. */
export function asymmetryOf(seed: number, amount: number): Asymmetry {
  const a = clamp01(amount);
  if (a === 0) return SYMMETRIC;
  const strong = hash3(seed, 811, 0) < 0.5 ? 'l' : 'r';
  const gain = 0.06 + 0.08 * hash3(seed, 811, 1);
  const lead = 0.025 + 0.035 * hash3(seed, 811, 2);
  const leader = hash3(seed, 811, 3) < 0.5 ? 'l' : 'r';
  return {
    gain: { l: 1 + a * (strong === 'l' ? gain : -gain), r: 1 + a * (strong === 'r' ? gain : -gain) },
    lag: { l: leader === 'l' ? 0 : a * lead, r: leader === 'r' ? 0 : a * lead },
  };
}

/** Units of a held or keyed preset mix (`weights` per preset id) at `intensity`; `fallback` collects baked B6 morphs. */
export function presetUnits(weights: Readonly<Record<string, number>>, intensity = 1, fallback?: Record<string, number>): UnitWeights {
  const out: UnitWeights = {};
  for (const [id, w] of Object.entries(weights)) {
    if (!(w > 0)) continue;
    const preset = presetOf(id);
    if (!preset) continue;
    addUnits(out, preset.units, w * intensity);
    if (fallback) for (const [m, v] of Object.entries(preset.fallback)) fallback[m] = Math.min(1, (fallback[m] ?? 0) + v * w * intensity);
  }
  return out;
}

/** The held expression (Face tab) giving way to the Face row by its total weight, plus the row's presets. */
export function mixPresets(held: { id: string | null; amount: number }, face: FaceLayers): Record<string, number> {
  const out: Record<string, number> = { ...face.presets };
  if (held.id) out[held.id] = Math.min(1, (out[held.id] ?? 0) + clamp01(held.amount) * (1 - face.total));
  return out;
}

/** Picks each unit from the sample of its side (left units from `l`, right from `r`, center from `c`) with the gains. */
export function sidedUnits(c: UnitWeights, l: UnitWeights, r: UnitWeights, asym: Asymmetry): UnitWeights {
  const out: UnitWeights = {};
  for (const unit of FACE_UNITS) {
    const side = unitSide(unit);
    const v = side === 'l' ? (l[unit] ?? 0) * asym.gain.l : side === 'r' ? (r[unit] ?? 0) * asym.gain.r : (c[unit] ?? 0);
    if (v > 0) out[unit as FaceUnit] = v;
  }
  return out;
}
