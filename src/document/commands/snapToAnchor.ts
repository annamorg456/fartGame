// Snap to anchor (SPEC §8.2, B10): one compound command (one undo step) that puts a character on a predefined anchor:
// the attachment (target = the furniture or the room, anchor id, the clip's pose family, zero placement) and the
// anchor's pose. The furniture can then move and the character follows (the attachment resolves against it).
// The caller picks a free anchor; a taken one (another character holds the same anchor) is refused here too.
import { anchorKey, isPredefined, occupants } from '../../interaction/anchors.ts';
import { type Attachment, isAttachmentPose, targetId, wouldCycle } from '../../interaction/attachment/model.ts';
import type { Command } from '../store.ts';
import type { Id, Vec3 } from '../types.ts';

export interface SnapPayload {
  id: Id;
  attachment: Attachment;
  clipId: string;
  /** The free-standing transform to keep (the spot the drag started from), so a later detach has a sane fallback. */
  position?: Vec3;
  label?: string;
}

export const snapToAnchor: Command<SnapPayload> = {
  type: 'character/snapToAnchor',
  label: ({ label }) => label ?? 'Snap to seat',
  apply: (doc, { id, attachment, clipId, position }) => {
    const entity = doc.entities[id];
    if (entity?.kind !== 'character' || !isAttachmentPose(attachment.pose) || !isPredefined(attachment.anchor)) return;
    const target = targetId(attachment.target);
    if (target !== null && (target === id || !doc.entities[target])) return;
    if (wouldCycle(doc, id, attachment.target)) return;
    if (occupants(doc, id).has(anchorKey(attachment.target, attachment.anchor))) return;
    entity.attachment = structuredClone(attachment);
    if (clipId.startsWith('clip.')) {
      entity.attachment.clipId = clipId;
      entity.pose.clipId = clipId;
    }
    if (position && position.every((v) => Number.isFinite(v))) entity.transform.position = [position[0], 0, position[2]];
  },
};
