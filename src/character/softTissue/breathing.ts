// Breathing (FLESH2, SPEC §39.4): a calm chest and belly motion at rest (12–16 breaths per minute, a seeded rate and
// phase per character), faster and deeper after exertion clips (runs, jumps, fights), faster and shallower during
// laughs and coughs, a little stronger for heavier bodies, scaled by the per-character Breathing amount. Stateless: the
// phase is the closed-form integral of the rate over the clip timeline, so any scene time gives the same breath
// (scrubbing and rendering match). Pure: no three.js.
import type { ClipBlock } from '../../animation/timeline/model.ts';
import type { BodyParams } from '../body/params.ts';
import { EXERTION_CLIPS } from '../materials/bloodFlow.ts';

/** Per-character Breathing amount (0–1) when the document has none. */
export const DEFAULT_BREATHING = 0.5;
/** Clips that make the breath fast and shallow while they play. */
export const HUFF_CLIPS = /laugh|cough|giggle|sneeze/;

/** Extra breaths per minute at full exertion; ramp-in and recovery time constants (s). */
const EXERTION_BOOST = 16;
const EXERTION_RAMP = 4;
const EXERTION_RECOVERY = 10;
const HUFF_BOOST = 10;
const HUFF_RECOVERY = 2.5;

/** Peak displacement (m) of the rib cage and the belly at a neutral body, the default amount, a resting breath. */
export const CHEST_AMPLITUDE = 0.0028;
export const BELLY_AMPLITUDE = 0.0038;

export interface BreathInputs {
  /** Clip blocks of the body layers. */
  blocks: readonly ClipBlock[];
  /** The Pose tab clip (plays where no block does). */
  poseClipId: string;
  /** Stable per character (the blink seed). */
  seed: number;
}

/** Deterministic 0–1 hash of the seed. */
export function seeded(seed: number, salt: number): number {
  const s = Math.sin((seed + 1) * 12.9898 + salt * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/** Resting rate of a character (breaths/min, 12–16). */
export const restRate = (seed: number): number => 12 + 4 * seeded(seed, 1);

interface Boost {
  start: number;
  end: number;
  peak: number;
  ramp: number;
  recovery: number;
}

function boosts(inputs: BreathInputs): Boost[] {
  const out: Boost[] = [];
  for (const b of inputs.blocks) {
    if (EXERTION_CLIPS.test(b.clipId)) out.push({ start: b.start, end: b.start + b.length, peak: EXERTION_BOOST, ramp: EXERTION_RAMP, recovery: EXERTION_RECOVERY });
    else if (HUFF_CLIPS.test(b.clipId)) out.push({ start: b.start, end: b.start + b.length, peak: HUFF_BOOST, ramp: 0.4, recovery: HUFF_RECOVERY });
  }
  return out;
}

/** Boost of one block at time t (breaths/min): ramps in while it plays, recovers exponentially after. */
function boostAt(b: Boost, t: number): number {
  if (t <= b.start) return 0;
  const level = (u: number): number => Math.min(1, (u - b.start) / b.ramp);
  if (t <= b.end) return b.peak * level(t);
  return b.peak * level(b.end) * Math.exp(-(t - b.end) / b.recovery);
}

/** ∫₀ᵗ boost (breaths/min × s), closed form. */
function boostIntegral(b: Boost, t: number): number {
  if (t <= b.start) return 0;
  const a = Math.min(t, b.end) - b.start;
  const during = a <= b.ramp ? (a * a) / (2 * b.ramp) : b.ramp / 2 + (a - b.ramp);
  let after = 0;
  if (t > b.end) {
    const level = Math.min(1, (b.end - b.start) / b.ramp);
    after = level * b.recovery * (1 - Math.exp(-(t - b.end) / b.recovery));
  }
  return b.peak * (during + after);
}

/** True when the Pose tab clip is the one playing at t (no block covers it). */
const poseClipPlays = (inputs: BreathInputs, t: number): boolean => !inputs.blocks.some((b) => t >= b.start && t <= b.start + b.length);

/** Breaths per minute at scene time t. */
export function breathRate(t: number, inputs: BreathInputs): number {
  let rate = restRate(inputs.seed);
  for (const b of boosts(inputs)) rate += boostAt(b, t);
  // A looping exertion or laugh clip on the Pose tab keeps the breath up (a constant, so the phase stays closed form).
  if (poseClipPlays(inputs, t)) {
    if (EXERTION_CLIPS.test(inputs.poseClipId)) rate += EXERTION_BOOST * 0.7;
    else if (HUFF_CLIPS.test(inputs.poseClipId)) rate += HUFF_BOOST * 0.7;
  }
  return Math.min(48, rate);
}

/** Breath phase in cycles at scene time t (the integral of the rate, plus a seeded offset). */
export function breathPhase(t: number, inputs: BreathInputs): number {
  const time = Math.max(0, t);
  let beats = restRate(inputs.seed) * time;
  for (const b of boosts(inputs)) beats += boostIntegral(b, time);
  if (EXERTION_CLIPS.test(inputs.poseClipId)) beats += EXERTION_BOOST * 0.7 * poseClipTime(inputs, time);
  else if (HUFF_CLIPS.test(inputs.poseClipId)) beats += HUFF_BOOST * 0.7 * poseClipTime(inputs, time);
  return beats / 60 + seeded(inputs.seed, 2);
}

/** Seconds of [0, t] not covered by any block (where the Pose tab clip plays). */
function poseClipTime(inputs: BreathInputs, t: number): number {
  const spans = inputs.blocks.map((b) => [Math.max(0, b.start), Math.min(t, b.start + b.length)] as const).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
  let covered = 0;
  let end = 0;
  for (const [a, b] of spans) {
    const from = Math.max(a, end);
    if (b > from) covered += b - from;
    end = Math.max(end, b);
  }
  return Math.max(0, t - covered);
}

/** One breath (0 = exhaled, 1 = inhaled): a quicker inhale (40%) and a slower exhale. */
export function breathWave(phase: number): number {
  const x = phase - Math.floor(phase);
  if (x < 0.4) return 0.5 - 0.5 * Math.cos((Math.PI * x) / 0.4);
  return 0.5 + 0.5 * Math.cos((Math.PI * (x - 0.4)) / 0.6);
}

/** Depth multiplier at t: deeper breaths after exertion (up to 1.8×), shallower while huffing (laughs, coughs). */
export function breathDepth(t: number, inputs: BreathInputs): number {
  let exertion = 0;
  let huff = 0;
  for (const b of boosts(inputs)) {
    const f = boostAt(b, t) / b.peak;
    if (b.peak === EXERTION_BOOST) exertion = Math.max(exertion, f);
    else huff = Math.max(huff, f);
  }
  if (poseClipPlays(inputs, t)) {
    if (EXERTION_CLIPS.test(inputs.poseClipId)) exertion = Math.max(exertion, 0.7);
    else if (HUFF_CLIPS.test(inputs.poseClipId)) huff = Math.max(huff, 0.7);
  }
  return (1 + 0.8 * exertion) * (1 - 0.35 * huff);
}

const clampUnit = (v: number | undefined): number => Math.min(1, Math.max(-1, Number.isFinite(v) ? (v as number) : 0));

/** Body strength: a little stronger for heavier bodies. */
export const breathBody = (body: Partial<BodyParams>): number => Math.min(1.6, Math.max(0.7, 1 + 0.35 * clampUnit(body.weight) - 0.1 * clampUnit(body.muscle)));

/**
 * Chest and belly displacement (m, along the rest normal) at scene time t. `amount` is the per-character Breathing
 * (0–1, default 0.5 = the calm breath above).
 */
export function breathOffsets(t: number, inputs: BreathInputs, body: Partial<BodyParams>, amount: number): { chest: number; belly: number; rate: number } {
  const a = Math.min(1, Math.max(0, Number.isFinite(amount) ? amount : DEFAULT_BREATHING)) / DEFAULT_BREATHING;
  const v = breathWave(breathPhase(t, inputs)) * breathDepth(t, inputs) * breathBody(body) * a;
  return { chest: CHEST_AMPLITUDE * v, belly: BELLY_AMPLITUDE * v, rate: breathRate(t, inputs) };
}
