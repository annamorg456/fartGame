// QR4 (SPEC §43.4): the fidget pool and its scheduler. Fidgets are authored clips (config/poses/idle/*, the B9 tool)
// played as derived timeline blocks (ids `life:<ms>`) on the layer they were made for: standing (cross the arms,
// hands on hips, hands in the pockets, scratch the head, rub the nose, adjust the hair, check the nails), seated (cross
// the legs, lean on the armrest, rub the knees, rub the nose, check the nails), lying (scratch, turn the head).
// Shifting the feet, re-sitting and the lying shift are procedural (idle.ts). The schedule is a pure function of the
// seed, the Liveliness, the posture spans and the busy spans (keyed blocks, reactions, transitions, talk gestures):
// fidgets never overlap each other or a busy span, and the same fidget never comes twice in a row (unless it is the
// only one that fits). Follow-up #44: a
// fidget plays only over the base clips it was authored on (`bases`: chair-height sits, lying on the back) and where
// the place allows it (`FidgetPlace`: an armrest on its side; nothing at the face or turning the head while the head is
// inside a box). Pure.
import type { ClipBlock, TimelineLayer } from '../timeline/model.ts';
import type { LifePosture } from './idle.ts';
import { hash3, lerp } from './noise.ts';

export type FidgetLayer = Extract<TimelineLayer, 'base' | 'upper' | 'head'>;

export interface FidgetDef {
  id: string;
  /** Clip ids; [0] is the default, the others body-shape variants (see `clipVariant`). */
  clips: readonly string[];
  layer: FidgetLayer;
  posture: LifePosture;
  /** Block length range (seconds); one-shots use their clip length when it is known. */
  length: readonly [number, number];
  blendIn: number;
  blendOut: number;
  /** Held poses loop inside the block; one-shots play once. */
  loop: boolean;
  /** Relative pick weight. */
  pick: number;
  /** Only over these base clips (prefix match, variants included), on any layer: the bases it was authored on. */
  bases?: readonly string[];
  /** The forearm rests on an armrest on this side: only where the seat has one there. */
  armrest?: 'l' | 'r';
  /** Brings a hand to the face or turns the head: never while the head is inside a box. */
  head?: boolean;
}

/** Where a character is when a fidget would start (document data): what a fidget needs there or must keep clear of. */
export interface FidgetPlace {
  /** Sides of the seat with an armrest (empty when there is none or it is unknown). */
  armrests: readonly ('l' | 'r')[];
  /** The head is inside a hollow prop (a head box). */
  headInside: boolean;
}

/** Nowhere special: no armrests, the head free. */
export const OPEN_PLACE: FidgetPlace = { armrests: [], headInside: false };

/** True when the place allows the fidget (an armrest on its side; a free head for face and head fidgets). */
export function fidgetFits(def: FidgetDef, place: FidgetPlace): boolean {
  if (def.armrest && !place.armrests.includes(def.armrest)) return false;
  return !(def.head && place.headInside);
}

/** Chair-height sits (the seated fidgets were authored on sit_couch): not the floor, a high ledge or cross-legged. */
const SEATED_BASES = ['clip.sit_couch', 'clip.sit_talking', 'clip.sit_bed_edge'] as const;
/** Upper seated fidgets also suit the desk sit (its torso is within a few degrees of sit_couch's). */
const SEATED_UPPER_BASES = [...SEATED_BASES, 'clip.typing'] as const;
/** On the back with the arms beside the body, like lie_back (the lying fidgets were authored on it). */
const LIE_BACK_BASES = ['clip.lie_back', 'clip.cov_snore', 'clip.cov_sleep_fidget', 'clip.fallen_starfish'] as const;

export const FIDGETS: readonly FidgetDef[] = [
  { id: 'cross_arms', clips: ['clip.idle_cross_arms', 'clip.idle_cross_arms_chest', 'clip.idle_cross_arms_belly'], layer: 'upper', posture: 'stand', length: [4, 8], blendIn: 0.7, blendOut: 0.7, loop: true, pick: 1.2 },
  { id: 'hands_on_hips', clips: ['clip.hands_on_hips'], layer: 'upper', posture: 'stand', length: [3.5, 6.5], blendIn: 0.6, blendOut: 0.6, loop: true, pick: 1 },
  { id: 'hands_pockets', clips: ['clip.idle_hands_pockets'], layer: 'upper', posture: 'stand', length: [4, 8], blendIn: 0.7, blendOut: 0.7, loop: true, pick: 1 },
  { id: 'scratch_head', clips: ['clip.idle_scratch_head'], layer: 'upper', posture: 'stand', length: [2.4, 2.4], blendIn: 0.25, blendOut: 0.3, loop: false, pick: 1, head: true },
  { id: 'rub_nose', clips: ['clip.idle_rub_nose'], layer: 'upper', posture: 'stand', length: [1.8, 1.8], blendIn: 0.2, blendOut: 0.3, loop: false, pick: 0.8, head: true },
  { id: 'adjust_hair', clips: ['clip.idle_adjust_hair'], layer: 'upper', posture: 'stand', length: [2.2, 2.2], blendIn: 0.25, blendOut: 0.3, loop: false, pick: 0.8, head: true },
  { id: 'check_nails', clips: ['clip.idle_check_nails'], layer: 'upper', posture: 'stand', length: [3, 3], blendIn: 0.3, blendOut: 0.35, loop: false, pick: 0.8 },
  { id: 'sit_cross_legs', clips: ['clip.idle_sit_cross_legs'], layer: 'base', posture: 'sit', length: [5, 10], blendIn: 0.9, blendOut: 0.9, loop: true, pick: 1, bases: SEATED_BASES },
  { id: 'sit_lean_armrest', clips: ['clip.idle_sit_lean_armrest'], layer: 'upper', posture: 'sit', length: [4, 8], blendIn: 0.8, blendOut: 0.8, loop: true, pick: 0.8, bases: SEATED_UPPER_BASES, armrest: 'r' },
  { id: 'sit_lean_armrest_l', clips: ['clip.idle_sit_lean_armrest_l'], layer: 'upper', posture: 'sit', length: [4, 8], blendIn: 0.8, blendOut: 0.8, loop: true, pick: 0.8, bases: SEATED_UPPER_BASES, armrest: 'l' },
  { id: 'sit_rub_knees', clips: ['clip.idle_sit_rub_knees'], layer: 'upper', posture: 'sit', length: [2.6, 2.6], blendIn: 0.3, blendOut: 0.35, loop: false, pick: 1, bases: SEATED_UPPER_BASES },
  { id: 'sit_rub_nose', clips: ['clip.idle_rub_nose'], layer: 'upper', posture: 'sit', length: [1.8, 1.8], blendIn: 0.2, blendOut: 0.3, loop: false, pick: 0.6, bases: SEATED_UPPER_BASES, head: true },
  { id: 'sit_check_nails', clips: ['clip.idle_check_nails'], layer: 'upper', posture: 'sit', length: [3, 3], blendIn: 0.3, blendOut: 0.35, loop: false, pick: 0.6, bases: SEATED_UPPER_BASES },
  { id: 'lie_scratch', clips: ['clip.idle_lie_scratch'], layer: 'upper', posture: 'lie', length: [2.4, 2.4], blendIn: 0.3, blendOut: 0.35, loop: false, pick: 1, bases: LIE_BACK_BASES },
  { id: 'lie_turn_head', clips: ['clip.idle_lie_turn_head'], layer: 'head', posture: 'lie', length: [3.2, 3.2], blendIn: 0.4, blendOut: 0.5, loop: false, pick: 1, bases: LIE_BACK_BASES, head: true },
];

/** Body-shape variant of a fidget: crossed arms rest on a fuller chest or belly (0 default, 1 chest, 2 belly). */
export function crossArmsVariant(body: { chest?: number; weight?: number; waist?: number }): 0 | 1 | 2 {
  const chest = body.chest ?? 0;
  const belly = 0.7 * (body.weight ?? 0) + 0.3 * (body.waist ?? 0);
  if (Math.max(chest, belly) < 0.35) return 0;
  return chest >= belly ? 1 : 2;
}

export interface PostureSpan {
  start: number;
  end: number;
  posture: LifePosture | null;
  /** The base clip playing (base-layer fidgets check `bases`). */
  clipId: string;
}

export interface Span {
  start: number;
  end: number;
  /** A one-shot reaction (relief afterwards: slow blinks). */
  reaction?: boolean;
}

export interface ScheduledFidget {
  /** Derived block id (`life:<start ms>`). */
  id: string;
  fidget: string;
  clipId: string;
  layer: FidgetLayer;
  start: number;
  length: number;
  blendIn: number;
  blendOut: number;
  loop: boolean;
}

export interface ScheduleInput {
  seed: number;
  liveliness: number;
  /** Schedule up to this time (seconds). */
  horizon: number;
  postures: readonly PostureSpan[];
  busy: readonly Span[];
  /** The clip a fidget plays (variant choice, availability); null skips it. */
  clipFor: (def: FidgetDef) => string | null;
  /** Where the character is at a time (armrests, the head in a box); absent = nowhere special (OPEN_PLACE). */
  placeAt?: (t: number) => FidgetPlace;
  /** One-shot clip length (seconds) when known. */
  lengthOf?: (clipId: string) => number | null;
  /** Restrict the pool (tests, QA). */
  pool?: readonly FidgetDef[];
}

/** Seconds between fidgets at a Liveliness: calm 24 s … fidgety 6 s (times a seeded 0.75–1.25). */
export const fidgetGap = (liveliness: number): number => lerp(24, 6, Math.min(1, Math.max(0, liveliness)));
/** Clearance kept to busy spans and between fidgets. */
export const FIDGET_MARGIN = 0.5;

function postureAt(spans: readonly PostureSpan[], t: number): PostureSpan | null {
  for (const s of spans) if (t >= s.start && t < s.end) return s;
  return null;
}

function blockedUntil(busy: readonly Span[], a: number, b: number): number | null {
  let until: number | null = null;
  for (const s of busy) {
    if (s.end + FIDGET_MARGIN <= a || s.start - FIDGET_MARGIN >= b) continue;
    until = Math.max(until ?? -Infinity, s.end + FIDGET_MARGIN);
  }
  return until;
}

function pickFidget(pool: readonly FidgetDef[], h: number): FidgetDef | null {
  const total = pool.reduce((n, d) => n + d.pick, 0);
  if (total <= 0) return null;
  let x = h * total;
  for (const d of pool) {
    x -= d.pick;
    if (x < 0) return d;
  }
  return pool[pool.length - 1] ?? null;
}

/** The fidgets of one character up to the horizon (sorted, non-overlapping). */
export function scheduleFidgets(input: ScheduleInput): ScheduledFidget[] {
  const pool = input.pool ?? FIDGETS;
  const gap = fidgetGap(input.liveliness);
  const out: ScheduledFidget[] = [];
  let previous = '';
  let t = lerp(6, 2, input.liveliness) + hash3(input.seed, 60, 0) * gap * 0.5;
  for (let k = 1; t < input.horizon && k < 2000; k++) {
    const span = postureAt(input.postures, t);
    if (!span?.posture) {
      const next = input.postures.find((s) => s.start > t && s.posture);
      if (!next) break;
      t = next.start + 1;
      continue;
    }
    // The fidgets that suit the posture, the base clip and the place, and have a clip to play; not the last one again
    // unless it is the only one.
    const place = input.placeAt?.(t) ?? OPEN_PLACE;
    const fitting = pool.filter((d) => d.posture === span.posture && (!d.bases || d.bases.some((b) => span.clipId.startsWith(b)))
      && fidgetFits(d, place) && input.clipFor(d) !== null);
    const fresh = fitting.filter((d) => d.id !== previous);
    const candidates = fresh.length > 0 ? fresh : fitting;
    const def = pickFidget(candidates, hash3(input.seed, 61, k));
    const clipId = def ? input.clipFor(def) : null;
    if (!def || !clipId) {
      t += gap * 0.5;
      continue;
    }
    const known = def.loop ? null : input.lengthOf?.(clipId) ?? null;
    const length = known ?? lerp(def.length[0], def.length[1], hash3(input.seed, 62, k));
    const end = t + length;
    const blocked = blockedUntil(input.busy, t, end);
    if (blocked !== null) {
      t = blocked + 0.3 + hash3(input.seed, 63, k) * 1.5;
      continue;
    }
    if (end + FIDGET_MARGIN > span.end) {
      t = span.end + 1;
      continue;
    }
    out.push({
      id: `life:${Math.round(t * 1000)}`, fidget: def.id, clipId, layer: def.layer,
      start: t, length, blendIn: def.blendIn, blendOut: def.blendOut, loop: def.loop,
    });
    previous = def.id;
    t = end + gap * (0.75 + 0.5 * hash3(input.seed, 64, k));
  }
  return out;
}

/** Fidgets as timeline blocks. */
export function fidgetBlock(f: ScheduledFidget): ClipBlock {
  return {
    id: f.id, clipId: f.clipId, start: f.start, length: f.length, speed: 1, offset: 0, weight: 1,
    blendIn: f.blendIn, blendOut: f.blendOut, loop: f.loop,
  };
}

export type LayerBlocks = Partial<Record<TimelineLayer, readonly ClipBlock[]>>;

/** Merges the fidget blocks into the character's layer rows (sorted by start). */
export function withFidgets(layers: LayerBlocks | null | undefined, fidgets: readonly ScheduledFidget[]): LayerBlocks | null | undefined {
  if (fidgets.length === 0) return layers;
  const out: LayerBlocks = { ...(layers ?? {}) };
  for (const f of fidgets) out[f.layer] = [...(out[f.layer] ?? []), fidgetBlock(f)];
  for (const layer of new Set(fidgets.map((f) => f.layer))) out[layer] = [...(out[layer] ?? [])].sort((a, b) => a.start - b.start);
  return out;
}

export const isFidgetBlock = (b: { id: string }): boolean => b.id.startsWith('life:');

/**
 * Busy spans of a character's blocks (before the fidgets): every Upper and Head block, Base one-shots and walks.
 * `info` tells the clip's kind (null = unknown: busy).
 */
export function busySpans(layers: LayerBlocks | null | undefined, info: (clipId: string) => { kind: string } | null): Span[] {
  const out: Span[] = [];
  for (const layer of ['base', 'upper', 'head'] as const) {
    for (const b of layers?.[layer] ?? []) {
      if (isFidgetBlock(b)) continue;
      const kind = info(b.clipId)?.kind ?? 'oneshot';
      const walk = /walk/.test(b.clipId);
      if (layer === 'base' && !walk && (kind === 'loop' || kind === 'pose')) continue;
      out.push({ start: b.start, end: b.start + b.length, ...(kind === 'oneshot' && layer !== 'base' ? { reaction: true } : {}) });
    }
  }
  // QR6: a fart performance (its body block on the Additive row) is a reaction: the idle life freezes under it.
  // QR7: so is a smell reaction's body (its markers are not).
  for (const b of layers?.additive ?? []) {
    if (b.clipId.startsWith('fartperf.') || (b.clipId.startsWith('smell.') && b.smell?.body)) out.push({ start: b.start, end: b.start + b.length, reaction: true });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** 1 when free, 0 inside a busy span (`ramp` s ramps at its ends): the idle life ducks under keyed motion. */
export function duckAt(busy: readonly Span[], t: number, ramp = 0.3): number {
  let cover = 0;
  for (const s of busy) {
    if (t < s.start - ramp || t > s.end + ramp) continue;
    const a = Math.min(1, (t - (s.start - ramp)) / ramp);
    const b = Math.min(1, (s.end + ramp - t) / ramp);
    cover = Math.max(cover, Math.min(a, b));
  }
  return 1 - Math.min(1, Math.max(0, cover));
}

/** Seconds since the end of the last reaction span before t (Infinity when none). */
export function sinceReaction(busy: readonly Span[], t: number): number {
  let best = Infinity;
  for (const s of busy) if (s.reaction && s.end <= t) best = Math.min(best, t - s.end);
  return best;
}
