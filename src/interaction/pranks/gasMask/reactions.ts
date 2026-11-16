// The gas mask wearer's reactions (SPEC §23.8, P7; follow-up #33, §23.9): derived blocks from the captures, never
// stored in the document. As the gas reaches the mask the eyes flash wide (surprised), then squeeze shut (the stink face)
// while the windows fill, weighted by the fill level, and ease into a disgusted squint while gas is left; taking the
// mask off with gas inside plays a cough (P2 reaction, upper body + head). Pure.
import type { ClipBlock, TimelineLayer } from '../../../animation/timeline/model.ts';
import { faceClipId } from '../../../animation/reactions/pool.ts';
import { type Capture, FILL_TIME, fillAt, releaseAmount } from './fill.ts';

type Layers = Partial<Record<TimelineLayer, readonly ClipBlock[]>>;

/** Length of the cough after taking the mask off (s). */
export const COUGH_LENGTH = 2.2;
/** Follow-up #33: the eyes squeeze shut this long after the gas arrives (s), and stay shut this long. */
export const SHUT_DELAY = 0.35;
export const SHUT_HOLD = FILL_TIME + 2.5;

const block = (id: string, clipId: string, start: number, length: number, weight: number, blend: [number, number], loop: boolean): ClipBlock => ({
  id, clipId, start: Math.max(0, start), length: Math.max(0.1, length), speed: 1, offset: 0, weight: Math.min(1, Math.max(0, weight)),
  blendIn: blend[0], blendOut: blend[1], loop,
});

/** Derived blocks of one wearer (by layer). */
export function maskReactionBlocks(maskId: string, captures: readonly Capture[], offAt: number | null, duration: number): Layers {
  const face: ClipBlock[] = [];
  const upper: ClipBlock[] = [];
  const head: ClipBlock[] = [];
  captures.forEach((c, i) => {
    if (offAt !== null && c.arrive >= offAt) return;
    const end = offAt ?? duration;
    face.push(block(`gm~${maskId}~wide~${i}`, faceClipId('expr_surprised'), c.arrive - 0.15, Math.min(0.55, end - c.arrive + 0.15), 0.9, [0.1, 0.2], true));
    const shut = c.arrive + SHUT_DELAY;
    if (shut >= end) return;
    const level = fillAt(captures, c.arrive + FILL_TIME, offAt).level;
    const hold = Math.min(SHUT_HOLD, end - shut);
    face.push(block(`gm~${maskId}~shut~${i}`, faceClipId('expr_stink_shut'), shut, hold, 0.75 + 0.25 * level, [0.15, 0.7], true));
    const squint = shut + hold - 0.6;
    if (squint < end - 0.2) {
      face.push(block(`gm~${maskId}~squint~${i}`, faceClipId('expr_disgusted'), squint, Math.min(5, end - squint), 0.4 + 0.5 * level, [0.6, 0.8], true));
    }
  });
  if (offAt !== null && releaseAmount(captures, offAt) > 0) {
    const length = Math.min(COUGH_LENGTH, Math.max(0.1, duration - offAt));
    upper.push(block(`gm~${maskId}~cough~u`, 'clip.react_cough', offAt + 0.15, length, 1, [0.2, 0.35], false));
    head.push(block(`gm~${maskId}~cough~h`, 'clip.react_cough', offAt + 0.15, length, 1, [0.2, 0.35], false));
    face.push(block(`gm~${maskId}~cough~f`, faceClipId('expr_disgusted'), offAt, length + 0.5, 0.8, [0.15, 0.5], true));
  }
  const out: Layers = {};
  if (face.length) out.face = face;
  if (upper.length) out.upper = upper;
  if (head.length) out.head = head;
  return out;
}

/** The character's layers plus derived blocks (unchanged object when there are none). */
export function withMaskReactions(layers: Layers | null | undefined, extra: Layers | null): Layers | null | undefined {
  if (!extra || Object.keys(extra).length === 0) return layers;
  const out: Layers = { ...(layers ?? {}) };
  for (const [layer, blocks] of Object.entries(extra) as Array<[TimelineLayer, readonly ClipBlock[]]>) {
    out[layer] = [...(out[layer] ?? []), ...blocks];
  }
  return out;
}
