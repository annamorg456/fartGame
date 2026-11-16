// Bed action command (SPEC §28.4, BL2): places one linked Base block (bedActions.ts) on a character, adding the bed's
// blanket first when the bed has none and stretching the timeline when the action runs past its end. One undo step.
import { snapToFrame, type ClipBlock, DURATION_RANGE } from '../../animation/timeline/model.ts';
import { bedActionOfClip, blockEnd } from '../../blanket/bedActions.ts';
import type { Command } from '../store.ts';
import type { BlanketEntity, Id } from '../types.ts';
import { addEntity } from './entities.ts';
import { cleanBlock } from './timeline/blocks.ts';
import { tracksOf } from './timeline/keys.ts';

export const placeBedAction: Command<{ characterId: Id; block: ClipBlock; blanket?: BlanketEntity }> = {
  type: 'bed/place-action',
  label: ({ block }) => bedActionOfClip(block.clipId)?.label ?? 'Bed action',
  apply: (doc, { characterId, block, blanket }) => {
    if (doc.entities[characterId]?.kind !== 'character' || !block.linked || !bedActionOfClip(block.clipId)) return;
    if (blanket && !doc.entities[blanket.id]) addEntity.apply(doc, { entity: blanket });
    const linked = doc.entities[block.linked.blanketId];
    if (linked?.kind !== 'blanket') return;
    const tracks = tracksOf(doc, characterId);
    tracks.layers ??= {};
    const list = (tracks.layers.base ??= []);
    if (list.some((b) => b.id === block.id)) return;
    const clean = cleanBlock(block, {}, doc.timeline.fps);
    list.push(clean);
    list.sort((a, b) => a.start - b.start);
    const end = blockEnd(clean);
    if (end > doc.timeline.duration) {
      doc.timeline.duration = Math.min(DURATION_RANGE[1], snapToFrame(Math.ceil(end * 2) / 2 + 0.5, doc.timeline.fps));
    }
  },
};
