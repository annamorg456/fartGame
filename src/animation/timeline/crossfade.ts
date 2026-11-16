// Clip blocks on character layer rows (SPEC §11.3, §26.1, §30.2): pure weights and clip times at scene time `t`.
// - Blend in/out ramp a block's weight (smoothstep).
// - Overlapping blocks on one layer crossfade over their overlap (the earlier fades out while the later fades in).
// - Blocks that only touch (gap ≤ 2 frames) get a 0.4 s crossfade centred on the boundary, clamped to half the shorter
//   block: the earlier holds/continues past its end, the later starts early on its first frame.
// - Loops wrap inside the block; one-shots hold their last frame. Outside every Base block the default pose plays
//   (the caller fills the remaining base weight).
import { ramp } from './easing.ts';
import type { ClipBlock, TimelineLayer } from './model.ts';

export const TOUCH_GAP_FRAMES = 2;
export const TOUCH_CROSSFADE = 0.4;

/** Clip duration lookup (null when the clip is unknown or not loaded: the block is skipped). */
export type ClipDuration = (clipId: string) => number | null;

export interface LayerSample {
  layer: TimelineLayer;
  blockId: string;
  clipId: string;
  /** Seconds into the clip. */
  localTime: number;
  weight: number;
  /** ANQ1: the block loops (the per-character variation shifts loop phases, src/animation/clips/variation.ts). */
  loop?: boolean;
}

export interface Span {
  block: ClipBlock;
  /** Effective start/end (touching blocks extend into each other). */
  start: number;
  end: number;
  fadeIn: number;
  fadeOut: number;
}

/** Effective spans with fade lengths, from the blocks of one layer. */
export function blockSpans(blocks: readonly ClipBlock[], fps: number): Span[] {
  const sorted = [...blocks].filter((b) => b.length > 0).sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  const spans: Span[] = sorted.map((block) => ({
    block, start: block.start, end: block.start + block.length,
    fadeIn: Math.max(0, block.blendIn), fadeOut: Math.max(0, block.blendOut),
  }));
  const touch = TOUCH_GAP_FRAMES / Math.max(1, fps) + 1e-6;
  for (let i = 0; i + 1 < spans.length; i++) {
    const a = spans[i]!;
    const b = spans[i + 1]!;
    const aEnd = a.block.start + a.block.length;
    const gap = b.block.start - aEnd;
    if (gap < 0) {
      // Overlap: crossfade across it (a fades out over exactly the region b fades in over).
      const overlap = Math.min(aEnd, b.end) - b.block.start;
      a.fadeOut = Math.max(a.fadeOut, overlap);
      b.fadeIn = Math.max(b.fadeIn, overlap);
    } else if (gap <= touch) {
      const d = Math.min(TOUCH_CROSSFADE, Math.min(a.block.length, b.block.length) / 2);
      const centre = (aEnd + b.block.start) / 2;
      a.end = Math.max(a.end, centre + d / 2);
      b.start = Math.min(b.start, centre - d / 2);
      a.fadeOut = Math.max(a.fadeOut, d);
      b.fadeIn = Math.max(b.fadeIn, d);
    }
  }
  return spans;
}

/** QR3: sides of a span that switch at once (inertial blending, polish/inertial.ts) instead of ramping. */
export interface StepSides {
  in: boolean;
  out: boolean;
}

/**
 * Follow-up #44: the instant an inertial step switches (seconds, on a 1 µs grid). The envelope's steps and the polish's
 * boundary decays (polish/inertial.ts boundaries) both read it, so a step and its decay start at the very same double:
 * `34.5 + 2.2 − 0.45` and a touching neighbour's `centre − d / 2` land on one instant whatever the float noise.
 */
export const stepInstant = (t: number): number => Math.round(t * 1e6) / 1e6;

/**
 * Envelope (0–1) of a span at `t`, before the block's own weight. QR3: an inertial side is a step (the fade-in side
 * at the span start, the fade-out side at the start of its fade); the runtime decays the difference over the fade.
 * Follow-up #44: both steps switch AT their instant (stepInstant: the incoming pose from `t = instant` on), the rule of
 * the polish's decays (polish/inertial.ts activeBoundaries: running from `t >= instant`, with the full outgoing −
 * incoming difference at that instant). The fade-out step used to switch only after its instant, so exactly at
 * start + length − blendOut the full difference landed on the still-outgoing pose: a doubled pose for one sample (a
 * lying bicycle's knee bent 169° backward, a cover-nose elbow over-bent to 203°).
 */
export function spanEnvelope(span: Span, t: number, step?: StepSides): number {
  if (t >= span.end || t < (step?.in ? stepInstant(span.start) : span.start)) return 0;
  let w = 1;
  if (span.fadeIn > 1e-6 && t < span.start + span.fadeIn && !step?.in) w = Math.min(w, ramp((t - span.start) / span.fadeIn));
  if (span.fadeOut > 1e-6) {
    if (step?.out) {
      if (t >= stepInstant(span.end - span.fadeOut)) return 0;
    } else if (t > span.end - span.fadeOut) w = Math.min(w, ramp((span.end - t) / span.fadeOut));
  }
  return w;
}

/**
 * QR3: which sides of each span blend inertially. The fade-in follows the block's own mode; a fade-out into an
 * overlapping or touching next block follows the incoming block's mode (a crossfade has one mode), else its own.
 */
export function stepSides(spans: readonly Span[], inertial: (block: ClipBlock) => boolean): StepSides[] {
  return spans.map((s, i) => {
    const next = spans[i + 1];
    const into = next && next.start < s.end ? next.block : s.block;
    return { in: inertial(s.block), out: inertial(into) };
  });
}

/** QR3 options of sampleLayers: inertial sides, the time the envelopes are read at, a clip rate per block. */
export interface SampleOptions {
  inertial?: (block: ClipBlock) => boolean;
  /** Envelope time (default `t`): the runtime samples both sides of a boundary at one clip time. */
  envelopeT?: number;
  /** Clip rate multiplier per block (posture timing), on top of the block speed. */
  rate?: (block: ClipBlock) => number;
}

/** Seconds into the clip for a block at scene time `t` (before the start: its first frame). */
export function blockClipTime(block: ClipBlock, t: number, duration: number, rate = 1): number {
  const d = Math.max(duration, 1e-3);
  const local = block.offset + Math.max(0, t - block.start) * block.speed * rate;
  if (block.loop) return ((local % d) + d) % d;
  return Math.min(Math.max(local, 0), d);
}

/** Every block of every layer that contributes at `t`, with its clip time and weight. */
export function sampleLayers(
  layers: Partial<Record<TimelineLayer, readonly ClipBlock[]>> | undefined, t: number, fps: number, duration: ClipDuration,
  opts: SampleOptions = {},
): LayerSample[] {
  const out: LayerSample[] = [];
  if (!layers) return out;
  const at = opts.envelopeT ?? t;
  for (const [layer, blocks] of Object.entries(layers) as Array<[TimelineLayer, readonly ClipBlock[] | undefined]>) {
    if (!blocks || blocks.length === 0) continue;
    const spans = blockSpans(blocks, fps);
    const steps = opts.inertial ? stepSides(spans, opts.inertial) : null;
    spans.forEach((span, i) => {
      const envelope = spanEnvelope(span, at, steps?.[i]);
      if (envelope <= 0) return;
      const d = duration(span.block.clipId);
      if (d === null) return;
      const weight = envelope * Math.min(1, Math.max(0, span.block.weight));
      if (weight <= 1e-5) return;
      const localTime = blockClipTime(span.block, t, d, opts.rate?.(span.block) ?? 1);
      out.push({ layer, blockId: span.block.id, clipId: span.block.clipId, localTime, weight, loop: span.block.loop });
    });
  }
  return out;
}

/** Follow-up #44: shortest dip through the base between two gestures (seconds, both ramps together). */
export const DIP_MIN = 0.6;

/**
 * Follow-up #44: two gestures on one layer that crossfade (overlap or touch) slerp each bone straight from one pose to
 * the other, which sends a hand or forearm through the body when the arms change a lot (hands on hips → crossed arms,
 * hands behind the back → pointing). When `dips(a, b, t)` says so, the pair goes through the layer below instead:
 * the earlier block ends at the middle of their crossfade, ramping out over its first half, and the later one starts
 * just after it (a 2.5-frame gap, so they no longer touch), ramping in over the second half, at the clip time it had
 * there. The dip lasts at least DIP_MIN. Blocks are returned sorted; untouched blocks are the same objects. Pure.
 */
export function dipCrossfades(blocks: readonly ClipBlock[], fps: number, dips: (a: ClipBlock, b: ClipBlock, t: number) => boolean): ClipBlock[] {
  const out = [...blocks].filter((b) => b.length > 0).sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  const touch = TOUCH_GAP_FRAMES / Math.max(1, fps) + 1e-6;
  const gap = (TOUCH_GAP_FRAMES + 0.5) / Math.max(1, fps);
  for (let i = 0; i + 1 < out.length; i++) {
    const a = out[i]!;
    const b = out[i + 1]!;
    const aEnd = a.start + a.length;
    const bEnd = b.start + b.length;
    const between = b.start - aEnd;
    if (between > touch || bEnd <= aEnd) continue;
    const window = between < 0 ? Math.min(aEnd, bEnd) - b.start : Math.min(TOUCH_CROSSFADE, Math.min(a.length, b.length) / 2);
    const centre = between < 0 ? (b.start + Math.min(aEnd, bEnd)) / 2 : (aEnd + b.start) / 2;
    if (!dips(a, b, centre)) continue;
    const half = Math.max(window, DIP_MIN) / 2;
    const aCut = centre - gap / 2;
    const bFrom = centre + gap / 2;
    const ramp = Math.max(half - gap / 2, 1 / Math.max(1, fps));
    // Each side keeps at least one ramp of its own; otherwise the pair crossfades as before.
    if (aCut - a.start < ramp || bEnd - bFrom < ramp) continue;
    out[i] = { ...a, length: aCut - a.start, blendOut: Math.max(a.blendOut, ramp) };
    out[i + 1] = { ...b, start: bFrom, length: bEnd - bFrom, offset: b.offset + (bFrom - b.start) * b.speed, blendIn: Math.max(b.blendIn, ramp) };
  }
  return out;
}

/** Total weight per layer (clamped to 1): the base remainder is the default pose's share. */
export function layerTotals(samples: readonly LayerSample[]): Record<TimelineLayer, number> {
  const totals: Record<TimelineLayer, number> = { base: 0, upper: 0, head: 0, face: 0, additive: 0, hair: 0 };
  for (const s of samples) totals[s.layer] += s.weight;
  for (const key of Object.keys(totals) as TimelineLayer[]) totals[key] = Math.min(1, totals[key]);
  return totals;
}
