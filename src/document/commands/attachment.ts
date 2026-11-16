// Attachment commands (SPEC §33.1–§33.2, ATT1). Each is one undo step: attach (attachment + family clip), detach
// (free-standing on the floor next to the target, standing idle), change pose (family + clip), placement (the six
// values, coalesced or inside a drag transaction; reset and paste use it too) and followTarget.
// World-dependent inputs (the auto frame, the detach spot, the frozen target frame) are computed by the caller.
import {
  type Attachment, type AttachmentPose, type FrozenFrame, isAttachmentPose, targetId, wouldCycle,
} from '../../interaction/attachment/model.ts';
import { cleanPlacementValue, type PlacementKey, placementParam } from '../../interaction/attachment/params.ts';
import type { Command } from '../store.ts';
import type { Id, Vec3 } from '../types.ts';

const cloneAttachment = (a: Attachment): Attachment => structuredClone(a);

export const attachCharacter: Command<{ id: Id; attachment: Attachment; clipId: string; label?: string }> = {
  type: 'character/attach',
  label: ({ label }) => label ?? 'Attach',
  apply: (doc, { id, attachment, clipId }) => {
    const entity = doc.entities[id];
    if (entity?.kind !== 'character' || !isAttachmentPose(attachment.pose)) return;
    const target = targetId(attachment.target);
    if (target !== null && (target === id || !doc.entities[target])) return;
    if (wouldCycle(doc, id, attachment.target)) return;
    entity.attachment = cloneAttachment(attachment);
    if (clipId.startsWith('clip.')) entity.pose.clipId = clipId;
  },
};

export const detachCharacter: Command<{ id: Id; position: Vec3; yawDeg: number; clipId: string }> = {
  type: 'character/detach',
  label: () => 'Detach',
  apply: (doc, { id, position, yawDeg, clipId }) => {
    const entity = doc.entities[id];
    if (entity?.kind !== 'character' || !entity.attachment) return;
    entity.attachment = null;
    if (position.every((v) => Number.isFinite(v))) entity.transform.position = [position[0], 0, position[2]];
    if (Number.isFinite(yawDeg)) entity.transform.rotationDeg = [0, yawDeg, 0];
    entity.transform.scale = [1, 1, 1];
    if (clipId.startsWith('clip.')) entity.pose.clipId = clipId;
  },
};

export const setAttachmentPose: Command<{ id: Id; pose: AttachmentPose; clipId: string }> = {
  type: 'character/attachmentPose',
  label: () => 'Change attachment pose',
  apply: (doc, { id, pose, clipId }) => {
    const entity = doc.entities[id];
    if (entity?.kind !== 'character' || !entity.attachment || !isAttachmentPose(pose)) return;
    entity.attachment.pose = pose;
    if (clipId.startsWith('clip.')) {
      entity.attachment.clipId = clipId;
      entity.pose.clipId = clipId;
    }
  },
};

export type PlacementPatch = Partial<Record<PlacementKey, number>>;

/** Applies placement values (unbounded, finite; invalid ones are ignored) to every attached character in `ids`. */
export const setPlacement: Command<{ ids: Id[]; patch: PlacementPatch; label?: string; coalesce?: string }> = {
  type: 'character/placement',
  label: ({ label }) => label ?? 'Change placement',
  coalesceKey: ({ coalesce }) => coalesce,
  apply: (doc, { ids, patch }) => {
    for (const id of ids) {
      const entity = doc.entities[id];
      if (entity?.kind !== 'character' || !entity.attachment) continue;
      for (const [key, value] of Object.entries(patch) as Array<[PlacementKey, number | undefined]>) {
        if (value === undefined) continue;
        const param = placementParam(key);
        const clean = cleanPlacementValue(param, value);
        if (clean !== null && param.get(entity.attachment) !== clean) param.set(entity.attachment, clean);
      }
    }
  },
};

export const ZERO_PATCH: Readonly<Required<PlacementPatch>> = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };

export const setFollowTarget: Command<{ id: Id; follow: boolean; frozen?: FrozenFrame }> = {
  type: 'character/followTarget',
  label: ({ follow }) => (follow ? 'Follow target' : 'Stop following target'),
  apply: (doc, { id, follow, frozen }) => {
    const entity = doc.entities[id];
    if (entity?.kind !== 'character' || !entity.attachment) return;
    entity.attachment.followTarget = follow;
    if (follow || !frozen) delete entity.attachment.frozenFrame;
    else entity.attachment.frozenFrame = structuredClone(frozen);
  },
};
