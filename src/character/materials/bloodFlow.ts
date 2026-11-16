// Blood flow (SPEC §39.1, SKIN1): cheeks, ears and neck flush with the embarrassed and laugh expressions (and the
// embarrassed / laughing clips), after exertion clips (jumps, bolts, fights, kicks) and briefly right after a fart.
// Stateless: a pure function of scene time and the character's tracks, so scrubbing and rendering match. Blushing
// lags the expression (rise ≈ 0.5 s) and fades over a few seconds, by a discrete convolution of the past emotion.
import type { ClipBlock, SceneEvent } from '../../animation/timeline/model.ts';

/** Clips that work the body hard enough to flush (ids of the clip library, `clip.<name>`). */
export const EXERTION_CLIPS = /jump|run|sprint|bolt|fight|kick|shove|yank|crawl|dance|squirm/;
/** Body clips that carry the blush themselves. */
export const EMOTION_CLIPS = /embarrass|laugh/;
/** Expression weights → flush strength. */
const EXPRESSION_FLUSH: Readonly<Record<string, number>> = { expr_embarrassed: 1, expr_laugh: 0.7 };

export interface FlushInputs {
  /** Mixed expression weights (held expression + Face row) at scene time t. */
  expressionAt: (t: number) => Readonly<Record<string, number>>;
  /** Clip blocks of the body layers (base, upper, head, additive). */
  blocks: readonly ClipBlock[];
  /** The Pose tab clip, playing where no block does. */
  poseClipId: string;
  /** The character's Events row. */
  events: readonly SceneEvent[];
}

const STEP = 0.25;
const SAMPLES = 17;
// Lag kernel K(s) = (1 − e^(−s/0.5)) · e^(−s/2), normalized over the samples (a held emotion converges to 1).
const KERNEL = (() => {
  const k = Array.from({ length: SAMPLES }, (_, i) => {
    const s = (i + 0.5) * STEP;
    return (1 - Math.exp(-s / 0.5)) * Math.exp(-s / 2);
  });
  const sum = k.reduce((a, b) => a + b, 0);
  return k.map((v) => v / sum);
})();

const inBlock = (b: ClipBlock, t: number): boolean => t >= b.start && t <= b.start + b.length;

function emotionAt(t: number, inputs: FlushInputs, emotionBlocks: readonly ClipBlock[], poseEmotion: boolean): number {
  const weights = inputs.expressionAt(t);
  let e = 0;
  for (const [id, k] of Object.entries(EXPRESSION_FLUSH)) e = Math.max(e, (weights[id] ?? 0) * k);
  if (emotionBlocks.some((b) => inBlock(b, t))) e = Math.max(e, 0.8);
  else if (poseEmotion && !inputs.blocks.some((b) => inBlock(b, t))) e = Math.max(e, 0.8);
  return e;
}

/** Exertion flush: builds over 3 s of activity, fades over about 6 s after it. */
function exertionAt(t: number, blocks: readonly ClipBlock[]): number {
  let f = 0;
  for (const b of blocks) {
    if (t < b.start) continue;
    const end = b.start + b.length;
    const level = Math.min(1, (Math.min(t, end) - b.start) / 3);
    f = Math.max(f, level * (t > end ? Math.exp(-(t - end) / 6) : 1));
  }
  return f * 0.75;
}

/** A fart's brief flush: up in 0.35 s, gone in a few seconds. */
function fartAt(t: number, events: readonly SceneEvent[]): number {
  let f = 0;
  for (const e of events) {
    if (e.kind !== 'fart' || t < e.t) continue;
    const dt = t - e.t;
    const rise = Math.min(1, dt / 0.35);
    f = Math.max(f, rise * rise * (3 - 2 * rise) * Math.exp(-dt / 2.2) * 0.6);
  }
  return f;
}

/** Flush (0–1) at scene time t. */
export function flushAt(t: number, inputs: FlushInputs): number {
  const emotionBlocks = inputs.blocks.filter((b) => EMOTION_CLIPS.test(b.clipId));
  const exertion = inputs.blocks.filter((b) => EXERTION_CLIPS.test(b.clipId));
  const poseEmotion = EMOTION_CLIPS.test(inputs.poseClipId);
  let emotion = 0;
  for (let i = 0; i < SAMPLES; i++) emotion += KERNEL[i]! * emotionAt(t - i * STEP, inputs, emotionBlocks, poseEmotion);
  let ex = exertionAt(t, exertion);
  if (EXERTION_CLIPS.test(inputs.poseClipId) && !inputs.blocks.some((b) => inBlock(b, t))) ex = Math.max(ex, 0.5);
  const parts = [Math.min(1, emotion), ex, fartAt(t, inputs.events)];
  return Math.min(1, 1 - parts.reduce((keep, f) => keep * (1 - f), 1));
}
