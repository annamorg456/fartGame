// Templated hair moves (HAIR1, SPEC §42): additive clips on the hair chains, as blocks on the character's Hair row
// (`clipId: 'hairmove.<id>'`), blended in and out like every layer clip (crossfade.ts envelopes, block weight = amount).
// Each move is a pure function of its local time: an offset per chain node in the head's frame (forward, up, side; in
// metres per metre of chain span, so long and short styles move alike), plus modifiers for the whole style: wet/flat
// hangs the strands straight down and flattens the volume, static frizz puffs it out. Pure.
import { blockClipTime, blockSpans, spanEnvelope } from '../../animation/timeline/crossfade.ts';
import type { ClipBlock } from '../../animation/timeline/model.ts';
import { smoothstep } from './vec.ts';

export const HAIR_MOVE_IDS = ['breeze', 'flip', 'shake', 'ruffle', 'wet', 'frizz'] as const;
export type HairMoveId = (typeof HAIR_MOVE_IDS)[number];

export interface HairMoveDef {
  id: HairMoveId;
  label: string;
  description: string;
  /** loop: wraps inside the block; oneshot: plays once (block = its length); hold: a state held for the block. */
  kind: 'loop' | 'oneshot' | 'hold';
  /** Seconds (one cycle for loops; the default block length for holds). */
  duration: number;
}

export const HAIR_MOVES: readonly HairMoveDef[] = [
  { id: 'breeze', label: 'Breeze sway', description: 'Gentle side-to-side sway (loops)', kind: 'loop', duration: 2.4 },
  { id: 'flip', label: 'Hair flip', description: 'Tosses the hair up and over to one side, then it falls back', kind: 'oneshot', duration: 1.3 },
  { id: 'shake', label: 'Head-shake whip', description: 'The hair whips left and right and settles', kind: 'oneshot', duration: 1.1 },
  { id: 'ruffle', label: 'Ruffle', description: 'Hands-through-hair tousle', kind: 'oneshot', duration: 1.6 },
  { id: 'wet', label: 'Wet / flat', description: 'Hangs straight down, flat on the head (comic aftermath)', kind: 'hold', duration: 3 },
  { id: 'frizz', label: 'Static frizz', description: 'Puffed out as if charged', kind: 'hold', duration: 3 },
];

export const HAIR_MOVE_PREFIX = 'hairmove.';
export const hairMoveClipId = (id: HairMoveId): string => `${HAIR_MOVE_PREFIX}${id}`;
export function hairMoveOf(clipId: string): HairMoveId | null {
  const id = clipId.startsWith(HAIR_MOVE_PREFIX) ? clipId.slice(HAIR_MOVE_PREFIX.length) : '';
  return (HAIR_MOVE_IDS as readonly string[]).includes(id) ? (id as HairMoveId) : null;
}
export const hairMoveDef = (id: HairMoveId): HairMoveDef => HAIR_MOVES.find((m) => m.id === id) ?? HAIR_MOVES[0]!;

export interface ActiveMove {
  id: HairMoveId;
  /** Envelope × block weight (0–1). */
  weight: number;
  /** Seconds into the move. */
  time: number;
}

/** The moves playing at scene time t on the Hair row. */
export function hairMovesAt(blocks: readonly ClipBlock[] | undefined, t: number, fps: number): ActiveMove[] {
  if (!blocks?.length) return [];
  const out: ActiveMove[] = [];
  for (const span of blockSpans(blocks, fps)) {
    const id = hairMoveOf(span.block.clipId);
    if (!id) continue;
    const weight = spanEnvelope(span, t) * Math.min(1, Math.max(0, span.block.weight));
    if (weight <= 1e-4) continue;
    const def = hairMoveDef(id);
    const length = def.kind === 'hold' ? Math.max(span.block.length, 1e-3) : def.duration;
    const block = def.kind === 'loop' ? { ...span.block, loop: true } : { ...span.block, loop: false };
    out.push({ id, weight, time: blockClipTime(block, t, length) });
  }
  return out;
}

/** Deterministic smooth noise in [−1, 1]. */
export function noise1(x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const h = (n: number): number => {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return (s - Math.floor(s)) * 2 - 1;
  };
  const u = f * f * (3 - 2 * f);
  return h(i) + (h(i + 1) - h(i)) * u;
}

/** Head-frame offset of a node: forward, up, side (+X of the head), in metres per metre of chain span. */
export type FrameOffset = [number, number, number];

/** Flip envelope: up fast, a short hold, then a damped fall back with a little overshoot. */
function flipAngle(t: number): number {
  if (t < 0.28) return smoothstep(0, 0.28, t);
  if (t < 0.42) return 1;
  const s = t - 0.42;
  return Math.exp(-4.2 * s) * Math.cos(2 * Math.PI * 1.1 * s) * (1 - smoothstep(0.75, 0.88, s / 1));
}

/**
 * Offset of node `s` (0 root … 1 tip) of a chain at azimuth `theta` (0 = face side) for one move at `time`. `chain` seeds
 * per-chain variation (ruffle).
 */
export function moveOffset(id: HairMoveId, time: number, s: number, theta: number, chain: number): FrameOffset {
  const w = Math.pow(Math.max(0, s), 1.3);
  switch (id) {
    case 'breeze': {
      const phase = (2 * Math.PI * time) / 2.4 - s * 1.4 + theta * 0.6;
      return [0.07 * Math.sin(phase * 0.5 + 1) * w, 0.03 * (1 - Math.cos(phase)) * w * s, 0.2 * Math.sin(phase) * w];
    }
    case 'flip': {
      // Rotate the strand about the forward axis toward +side by up to 110°: tip moves (sin α, 1 − cos α) × span; the
      // bend grows toward the tips (s²) so the roots stay on the head.
      const a = flipAngle(time - 0.05 * s) * (110 * Math.PI) / 180;
      const w2 = s * s;
      return [-0.12 * Math.abs(Math.sin(a)) * w2, (1 - Math.cos(a)) * w2, Math.sin(a) * w2];
    }
    case 'shake': {
      const phase = 2 * Math.PI * 2.8 * time - s * 1.3;
      const decay = Math.exp(-2.4 * time) * smoothstep(0, 0.08, time);
      return [0, 0.05 * Math.abs(Math.sin(phase)) * decay * w, 0.5 * Math.sin(phase) * decay * w];
    }
    case 'ruffle': {
      const env = Math.sin(Math.PI * Math.min(1, Math.max(0, time / 1.6)));
      const x = time * 5 + chain * 7.31;
      return [0.16 * noise1(x) * env * w, 0.12 * Math.abs(noise1(x + 31.7)) * env * w, 0.16 * noise1(x + 63.1) * env * w];
    }
    case 'frizz': {
      // Outward from the head's axis (the solver turns side/forward by the chain's azimuth) plus a static jitter.
      return [0.06 * noise1(chain * 3.7) * w, 0.08 * w, 0.06 * noise1(chain * 5.3 + 9) * w];
    }
    case 'wet':
    default:
      return [0, 0, 0];
  }
}

export interface MoveModifiers {
  /** 0–1: strands hang straight down (wet). */
  straighten: number;
  /** −1 (flat on the head) … +1 (puffed out): the cap volume, in the shader. */
  puff: number;
  /** 0–1: strands splay out from the head (frizz). */
  spread: number;
}

export function moveModifiers(moves: readonly ActiveMove[]): MoveModifiers {
  let straighten = 0;
  let puff = 0;
  let spread = 0;
  for (const m of moves) {
    if (m.id === 'wet') {
      straighten = Math.max(straighten, m.weight);
      puff -= 0.85 * m.weight;
    } else if (m.id === 'frizz') {
      spread = Math.max(spread, m.weight);
      puff += m.weight;
    } else if (m.id === 'ruffle') {
      puff += 0.35 * m.weight * Math.sin(Math.PI * Math.min(1, Math.max(0, m.time / 1.6)));
    }
  }
  return { straighten, puff: Math.min(1, Math.max(-1, puff)), spread };
}

/** Sum of the active moves' offsets for one node (head frame, × chain span). */
export function movesOffset(moves: readonly ActiveMove[], s: number, theta: number, chain: number): FrameOffset {
  const out: FrameOffset = [0, 0, 0];
  for (const m of moves) {
    const o = moveOffset(m.id, m.time, s, theta, chain);
    out[0] += o[0] * m.weight;
    out[1] += o[1] * m.weight;
    out[2] += o[2] * m.weight;
  }
  return out;
}
