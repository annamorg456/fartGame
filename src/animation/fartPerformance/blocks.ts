// QR6 (SPEC §43.6): a fart performance as derived timeline blocks (like reaction blocks, never stored until converted):
//   - the body on the Additive row: `fartperf.<style>`, carrying its whole plan (`ClipBlock.fartPerf.body`); not a mixer
//     clip: the runtime's FartRig poses it (procedural additive offsets over any base clip, planted feet kept);
//   - gestures on the Upper row (gestures.ts: per style and pose family, the seat's room and the clip's own
//     compatible bases), when the clip is installed;
//   - the face on the Face row (brace, action, release and aftermath expressions; whistling uses single units).
// Ids `fp~<event>~<part>`; "Convert to editable" stores copies with fresh ids that keep `fartPerf.eventId`, which keeps
// the derived ones of that event away. Pure.
import { unitClipId } from '../../character/head/units.ts';
import { faceClipId } from '../reactions/pool.ts';
import type { ClipBlock, TimelineLayer } from '../timeline/model.ts';
import type { PerfBody } from './body.ts';
import { actionGesture, afterGesture, exitTiming, type Gesture, gestureBlockWeight, type GestureSuits, PERF_CLIPS } from './gestures.ts';
import type { PerformancePlan } from './plan.ts';
import type { Aftermath, FartStyle } from './styles.ts';
import type { ExpressionId } from '../../document/types.ts';

export { actionGesture, afterGesture, HANDS_ON_SEAT_MIN_ROOM, PERF_CLIPS, seatTakesHands } from './gestures.ts';

export type LayerBlocks = Partial<Record<TimelineLayer, readonly ClipBlock[]>>;

/** What a performance block carries (`ClipBlock.fartPerf`): its event, and on the body block the plan. */
export interface FartPerfTag {
  eventId: string;
  body?: PerfBody;
}

export const PERF_CLIP_PREFIX = 'fartperf.';
export const isPerformanceClip = (clipId: string): boolean => clipId.startsWith(PERF_CLIP_PREFIX);
export const performanceClipId = (style: FartStyle): string => `${PERF_CLIP_PREFIX}${style}`;
export const perfBlockId = (eventId: string, part: string): string => `fp~${eventId}~${part}`;
export const isDerivedPerformance = (b: { id: string }): boolean => b.id.startsWith('fp~');

type Face = Array<{ id: ExpressionId; w: number } | { unit: string; w: number }>;

/** Face per phase (brace, action, release; empty = none). */
const STYLE_FACE: Readonly<Record<FartStyle, { brace: Face; action: Face; release: Face }>> = {
  sneaky: { brace: [], action: [{ unit: 'mouthPressLeft', w: 0.7 }, { unit: 'mouthPressRight', w: 0.7 }, { unit: 'eyeWideLeft', w: 0.35 }, { unit: 'eyeWideRight', w: 0.35 }], release: [] },
  proud: { brace: [{ id: 'expr_smirk', w: 0.5 }], action: [{ id: 'expr_smile', w: 0.95 }], release: [] },
  strained: { brace: [{ id: 'expr_hold_breath', w: 0.9 }], action: [{ id: 'expr_strain', w: 1 }], release: [{ id: 'expr_relief', w: 0.9 }] },
  surprised: { brace: [], action: [{ id: 'expr_surprised', w: 1 }], release: [{ id: 'expr_embarrassed', w: 0.7 }] },
  relieved: { brace: [{ id: 'expr_hold_breath', w: 0.6 }], action: [{ id: 'expr_relief', w: 1 }], release: [{ id: 'expr_relief', w: 0.8 }] },
  squeaker: { brace: [], action: [{ id: 'expr_strain', w: 0.55 }], release: [{ id: 'expr_embarrassed', w: 0.8 }] },
  blame: { brace: [{ id: 'expr_surprised', w: 0.4 }], action: [{ id: 'expr_disgusted', w: 0.7 }], release: [] },
};

const AFTER_FACE: Readonly<Record<Aftermath, Face>> = {
  fan: [{ id: 'expr_disgusted', w: 0.45 }],
  waft: [{ id: 'expr_smile', w: 0.8 }],
  smug: [{ id: 'expr_smirk', w: 0.9 }],
  whistle: [{ unit: 'mouthPucker', w: 0.85 }, { unit: 'mouthFunnel', w: 0.3 }, { unit: 'browInnerUp', w: 0.45 }],
};

const r3 = (v: number): number => Math.round(v * 1000) / 1000;

function block(id: string, clipId: string, start: number, length: number, o: Partial<ClipBlock> & { eventId: string }): ClipBlock {
  const len = Math.max(0.1, r3(length));
  const { eventId, ...rest } = o;
  return {
    id, clipId, start: r3(Math.max(0, start)), length: len, speed: 1, offset: 0, weight: 1,
    blendIn: Math.min(0.25, len / 2), blendOut: Math.min(0.35, len / 2), loop: false, ...rest, fartPerf: { eventId },
  };
}

export interface BlockOptions {
  /** Clip installed (gestures whose clip is missing are skipped). */
  hasClip: (clipId: string) => boolean;
  /** Clip length (s) at speed 1, null when unknown. */
  clipLength: (clipId: string) => number | null;
  /** The crossed-arms clip for this body (QR4's variants). */
  crossArms?: string;
  /** Seated: the seat's room beside the hips (m, the seat anchor's occupancy radius; 0 = none; absent = unknown). */
  seatRoom?: number | null;
  /** The clip claims the family's posture (its compatible bases; absent = every gesture suits). */
  suits?: GestureSuits;
  /** The character's posture rate for one-shots (on top of the block speed, polish/posture.ts; absent = 1). */
  oneshotRate?: number;
}

/** The derived blocks of one performance, by layer. */
export function performanceBlocks(plan: PerformancePlan, o: BlockOptions): LayerBlocks {
  const { body, eventId } = plan;
  const [a, d, r, m, fade] = body.phases;
  const t0 = plan.start;
  const tEvent = t0 + a;
  const tRelease = tEvent + d;
  const tAfter = tRelease + r;
  const end = t0 + plan.length;
  const k = Math.min(1, body.scale);
  const out: { additive: ClipBlock[]; upper: ClipBlock[]; face: ClipBlock[] } = { additive: [], upper: [], face: [] };
  out.additive.push(block(perfBlockId(eventId, 'body'), performanceClipId(body.style), t0, plan.length, {
    eventId, blendIn: 0, blendOut: Math.min(fade, plan.length / 2), weight: 1,
  }));
  out.additive[0]!.fartPerf = { eventId, body };
  const gestureWeight = r3(Math.min(1, 0.55 + 0.45 * k) * Math.min(1, body.scale * 1.5));
  const push = (part: string, g: Gesture | null, start: number, stop: number, blend: [number, number]): void => {
    const weight = g ? gestureBlockWeight(g, gestureWeight) : null;
    if (!g || weight === null || !o.hasClip(g.clipId)) return;
    if (o.suits && !o.suits(g.clipId, body.family)) return;
    const own = o.clipLength(g.clipId);
    const offset = g.offset ?? 0;
    let avail = stop - start;
    if (g.max) avail = Math.min(avail, g.max);
    // A one-shot with an authored way out blends out only once its hands are out of the contact (sped up a little or
    // skipped when the beat is short); contact gestures play at full weight (gestureBlockWeight).
    const rate = o.oneshotRate && o.oneshotRate > 1e-3 ? o.oneshotRate : 1;
    const timing = !g.loop && g.exit !== undefined
      ? exitTiming(avail, g.exit, blend[1], offset, own, rate)
      : { length: !g.loop && own ? Math.min(avail, (own - offset) / rate) : avail, speed: 1, blendOut: blend[1] };
    if (!timing || timing.length < 0.2) return;
    out.upper.push(block(perfBlockId(eventId, part), g.clipId, start, timing.length, {
      eventId, offset, loop: g.loop, weight, blendIn: blend[0], blendOut: timing.blendOut, speed: timing.speed,
    }));
  };
  const act = actionGesture(body.style, body.family, o.seatRoom);
  const afterG = body.after ? afterGesture(body.after, body.family, o.crossArms ?? PERF_CLIPS.crossArms) : null;
  // The action gesture runs from the brace to the release (into the aftermath when there is no aftermath gesture).
  const actEnd = afterG ? tAfter + 0.1 : Math.min(end - fade * 0.5, tAfter + 0.6);
  push('g1', act, Math.max(t0, tEvent - a * 0.6), actEnd, [Math.min(0.3, a + 0.1), 0.4]);
  if (afterG) push('g2', afterG, tAfter - 0.15, end, [0.35, Math.min(0.5, fade)]);
  // Face: brace → action → release → aftermath (each a Face-row block; presets crossfade on the row).
  const faces = STYLE_FACE[body.style];
  const fw = Math.min(1, 0.6 + 0.4 * k);
  const pushFace = (part: string, list: Face, start: number, stop: number): void => {
    list.forEach((f, i) => {
      const length = stop - start;
      if (length < 0.12) return;
      const clipId = 'unit' in f ? unitClipId(f.unit as Parameters<typeof unitClipId>[0]) : faceClipId(f.id);
      out.face.push(block(perfBlockId(eventId, `${part}${i}`), clipId, start, length, {
        eventId, loop: true, weight: r3(Math.min(1, f.w * fw)), blendIn: Math.min(0.2, length / 2), blendOut: Math.min(0.3, length / 2),
      }));
    });
  };
  pushFace('fb', faces.brace, t0, tEvent + 0.05);
  pushFace('fa', faces.action, tEvent - 0.05, tRelease + r * 0.5);
  pushFace('fr', faces.release, tRelease, tAfter + 0.35);
  if (body.after && m > 0.3) pushFace('fm', AFTER_FACE[body.after], tAfter, end);
  const layers: LayerBlocks = { additive: out.additive };
  if (out.upper.length) layers.upper = out.upper;
  if (out.face.length) layers.face = out.face;
  return layers;
}

/** Merges performance blocks into the character's rows (sorted by start; the same object when there are none). */
export function withPerformances(layers: LayerBlocks | null | undefined, extra: LayerBlocks | null): LayerBlocks | null | undefined {
  if (!extra || Object.keys(extra).length === 0) return layers;
  const out: LayerBlocks = { ...(layers ?? {}) };
  for (const [layer, list] of Object.entries(extra) as Array<[TimelineLayer, readonly ClipBlock[]]>) {
    if (!list.length) continue;
    out[layer] = [...(out[layer] ?? []), ...list].sort((x, y) => x.start - y.start || x.id.localeCompare(y.id));
  }
  return out;
}

/** Events whose performance the user converted (a stored block keeps its `fartPerf.eventId`). */
export function convertedEvents(layers: LayerBlocks | null | undefined): Set<string> {
  const out = new Set<string>();
  for (const list of Object.values(layers ?? {})) for (const b of list ?? []) if (b.fartPerf && !isDerivedPerformance(b)) out.add(b.fartPerf.eventId);
  return out;
}

/** "Convert to editable": stored copies of a performance's blocks with fresh ids (one entry per block). */
export function editablePerformance(layers: LayerBlocks, newId: () => string): Array<{ layer: TimelineLayer; block: ClipBlock }> {
  const out: Array<{ layer: TimelineLayer; block: ClipBlock }> = [];
  for (const [layer, list] of Object.entries(layers) as Array<[TimelineLayer, readonly ClipBlock[]]>) {
    for (const b of list) out.push({ layer, block: { ...b, id: newId() } });
  }
  return out;
}
