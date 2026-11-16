// Follow-up #33 (SPEC §37.3): a fart inside a prank box reaches everyone in that box. The cloud stays inside and leaks
// out round the necks in the top holes, so each occupant's eyes flash wide, then squeeze shut (the stink face) and
// ease into a disgusted squint; a farter inside smells it a moment after the others. #35: a fart into the box through
// a hole (`event.into`) does the same to the people inside. Derived face blocks, never stored (like the gas mask
// wearer's, §23.9); they follow the fart, the box and the attachments. Pure.
import type { AssetEntry } from '../../assets/manifest.ts';
import { faceClipId } from '../../animation/reactions/pool.ts';
import type { ClipBlock, SceneEvent, TimelineLayer } from '../../animation/timeline/model.ts';
import type { Id, SceneDoc } from '../../document/types.ts';
import { eventAmount } from '../../particles/events.ts';
import { containerOf, fartBoxOf } from '../attachment/containerGas.ts';

type Layers = Partial<Record<TimelineLayer, readonly ClipBlock[]>>;

/** Seconds until the gas leaking round the neck reaches the other occupants, and the farter. */
export const BOX_SMELL_DELAY = 0.5;
export const BOX_FARTER_DELAY = 1.3;

const block = (id: string, clipId: string, start: number, length: number, weight: number, blend: [number, number]): ClipBlock => ({
  id, clipId, start: Math.max(0, start), length: Math.max(0.1, length), speed: 1, offset: 0, weight: Math.min(1, Math.max(0, weight)),
  blendIn: blend[0], blendOut: blend[1], loop: true,
});

/** How long the eyes stay shut (s): longer for bigger farts and a lingering wisp. */
export function shutHold(event: SceneEvent): number {
  const amount = Math.max(0, eventAmount(event));
  const linger = event.linger?.enabled ? Math.min(2, event.linger.duration * 0.3) : 0;
  return Math.min(6, Math.max(2, 2.2 + 1.3 * amount + linger));
}

/** The derived face blocks of one character for the farts in the boxes it is in, or null. */
export function boxSmellBlocks(doc: SceneDoc, characterId: Id, asset: (id: string) => AssetEntry | undefined): Layers | null {
  if (doc.entities[characterId]?.kind !== 'character') return null;
  const face: ClipBlock[] = [];
  const end = doc.timeline.duration;
  for (const [farterId, track] of Object.entries(doc.timeline.tracks)) {
    if (doc.entities[farterId]?.kind !== 'character') continue;
    for (const event of track.events ?? []) {
      if (event.kind !== 'fart' || event.t >= end) continue;
      const box = fartBoxOf(doc, farterId, event, asset);
      if (!box || containerOf(doc, characterId, event.t, asset)?.propId !== box.propId) continue;
      const self = farterId === characterId;
      const amount = Math.max(0, eventAmount(event));
      const at = event.t + (self ? BOX_FARTER_DELAY : BOX_SMELL_DELAY);
      if (at >= end) continue;
      const key = `bx~${event.id}~${characterId}`;
      if (!self) face.push(block(`${key}~wide`, faceClipId('expr_surprised'), at - 0.1, Math.min(0.45, end - at), 0.75, [0.08, 0.2]));
      const shut = at + 0.25;
      const hold = Math.min(shutHold(event) * (self ? 0.8 : 1), end - shut);
      if (hold <= 0.1) continue;
      face.push(block(`${key}~shut`, faceClipId('expr_stink_shut'), shut, hold, 0.8 + 0.2 * Math.min(1, amount), [0.15, 0.7]));
      const squint = shut + hold - 0.6;
      if (squint < end - 0.2) face.push(block(`${key}~squint`, faceClipId('expr_disgusted'), squint, Math.min(2.5, end - squint), 0.55, [0.6, 0.8]));
    }
  }
  return face.length ? { face } : null;
}
