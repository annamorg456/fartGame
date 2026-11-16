// Attachment actions (SPEC §33.1–§33.2, ATT1) for the Properties panel and the viewport. Each is one command (one
// undo step); slider drags run inside a history transaction. World-dependent inputs (the auto frame on the target,
// the detach spot, the frozen target frame) are measured here on the live scene and passed to the pure commands.
import { Matrix4, Vector3 } from 'three';
import { clipHasSex } from '../animation/clips/catalog.ts';
import {
  attachCharacter, detachCharacter, type PlacementPatch, setAttachmentPose, setFollowTarget, setPlacement, ZERO_PATCH,
} from '../document/commands/attachment.ts';
import { docs } from '../document/store.ts';
import type { CharacterEntity, Id, Vec3 } from '../document/types.ts';
import {
  type AttachmentPose, type AttachmentTarget, type AutoFrame, copyPlacement, createAttachment, defaultClipForFamily, detachSpot,
  POSE_LABELS, STANDING_IDLE_CLIP, wouldCycle,
} from '../interaction/attachment/model.ts';
import { PLACEMENT_PARAMS, type PlacementKey } from '../interaction/attachment/params.ts';
import { freezeFrame } from '../interaction/attachment/resolve.ts';
import { localBounds, targetFootprint, targetMatrixOf, worldPositionOf } from '../viewport/gizmo/attachmentSpace.ts';
import { rootOf, viewState } from '../viewport/objects.ts';
import { hasAnchors, snapToNearestFree } from './anchorActions.ts';
import { useAssets } from './assets.ts';
import { editor } from './editorStore.ts';

const doc = () => docs.store.getState().doc;

function character(id: Id): CharacterEntity | undefined {
  const entity = doc().entities[id];
  return entity?.kind === 'character' ? entity : undefined;
}

export function familyClip(pose: AttachmentPose, sex: 'female' | 'male'): string {
  const registry = useAssets.getState().registry;
  const clips = (registry?.ofType('clip') ?? [])
    .filter((entry) => clipHasSex(entry, sex))
    .map((entry) => ({ id: entry.id, family: entry.clip?.family, order: entry.clip?.order }));
  return defaultClipForFamily(pose, clips);
}

const r4 = (v: number): number => {
  const x = Math.round(v * 10000) / 10000;
  return Object.is(x, -0) ? 0 : x;
};

/** Horizontal direction toward the camera in a local space (inverse world matrix given), or +Z. */
function towardCamera(inverseWorld: Matrix4, from: Vector3): Vec3 {
  const camera = viewState.camera?.position;
  if (!camera) return [0, 0, 1];
  const local = camera.clone().applyMatrix4(inverseWorld).sub(from);
  local.y = 0;
  if (local.lengthSq() < 1e-8) return [0, 0, 1];
  local.normalize();
  return [r4(local.x), 0, r4(local.z)];
}

/**
 * The minimal auto frame of ATT1: the top center of the target's bounds, in the target's local space, facing the
 * camera (ATT2 replaces it with raycast placement). The floor: where the character stands now.
 */
function topCenterFrame(target: AttachmentTarget, characterId: Id): AutoFrame | null {
  if (target.type === 'floor') {
    const self = character(characterId);
    const p = self ? worldPositionOf(self) : [0, 0, 0];
    const at = new Vector3(p[0], 0, p[2]);
    return { position: [r4(at.x), 0, r4(at.z)], normal: [0, 1, 0], forward: towardCamera(new Matrix4(), at) };
  }
  const root = rootOf(target.id);
  if (!root) return null;
  const box = localBounds(root);
  if (box.isEmpty()) return null;
  const top = new Vector3((box.min.x + box.max.x) / 2, box.max.y, (box.min.z + box.max.z) / 2);
  const inverse = new Matrix4().copy(root.matrixWorld).invert();
  return { position: [r4(top.x), r4(top.y), r4(top.z)], normal: [0, 1, 0], forward: towardCamera(inverse, top) };
}

export function targetName(target: AttachmentTarget): string {
  if (target.type === 'floor') return 'the floor';
  return doc().entities[target.id]?.name ?? 'a missing item';
}

/**
 * Attach a character to a target (top center, `sit`; the floor: `sit-cross-legged`). Returns false if not possible.
 * B10: furniture with predefined anchors (couch seats, bed, chair, mirror) uses the nearest free anchor instead.
 */
export function attachTo(characterId: Id, target: AttachmentTarget, pose?: AttachmentPose): boolean {
  const self = character(characterId);
  if (!self) return false;
  if (target.type !== 'floor' && (target.id === characterId || !doc().entities[target.id])) return false;
  if (wouldCycle(doc(), characterId, target)) {
    editor.toast('That would make a loop: the target already rests on this character', 'error');
    return false;
  }
  if (target.type === 'object' && !pose && hasAnchors(target.id)) {
    if (snapToNearestFree(characterId, target.id)) return true;
    editor.toast(`Every spot on ${targetName(target)} is taken`, 'error');
    return false;
  }
  const frame = topCenterFrame(target, characterId);
  if (!frame) {
    editor.toast('The target is not loaded yet', 'error');
    return false;
  }
  const family = pose ?? (target.type === 'floor' ? 'sit-cross-legged' : 'sit');
  const clipId = familyClip(family, self.source.sex);
  const attachment = { ...createAttachment(target, family, frame), clipId };
  docs.dispatch(attachCharacter, { id: characterId, attachment, clipId, label: `${POSE_LABELS[family]} on ${targetName(target)}` });
  return true;
}

/** "Attach to selected object": the selected character rests on the other selected item. */
export function attachSelectionToObject(): boolean {
  const { selection } = editor.get();
  const entities = doc().entities;
  const characterId = selection.find((id) => entities[id]?.kind === 'character');
  const targetIdSel = [...selection].reverse().find((id) => id !== characterId && entities[id]);
  if (!characterId || !targetIdSel) return false;
  const target: AttachmentTarget = entities[targetIdSel]?.kind === 'character'
    ? { type: 'character', id: targetIdSel }
    : { type: 'object', id: targetIdSel };
  const ok = attachTo(characterId, target);
  if (ok) editor.select([characterId]);
  return ok;
}

/** Detach (one command): standing idle on the floor next to the target, on the side facing the camera. */
export function detach(characterId: Id): void {
  const self = character(characterId);
  const attachment = self?.attachment;
  if (!self || !attachment) return;
  const camera = viewState.camera?.position;
  const cam: Vec3 | null = camera ? [camera.x, camera.y, camera.z] : null;
  const footprint = targetFootprint(attachment.target);
  const here = worldPositionOf(self);
  const spot = detachSpot(footprint?.center ?? here, footprint?.radius ?? 0, cam, footprint ? 0.35 : 0);
  docs.dispatch(detachCharacter, { id: characterId, position: spot.position, yawDeg: spot.yawDeg, clipId: STANDING_IDLE_CLIP });
}

/** Change pose family (one command): the family's default clip comes with it. */
export function changeAttachmentPose(characterId: Id, pose: AttachmentPose): void {
  const self = character(characterId);
  if (!self?.attachment) return;
  docs.dispatch(setAttachmentPose, { id: characterId, pose, clipId: familyClip(pose, self.source.sex) });
}

export function setPlacementValue(id: Id, key: PlacementKey, value: number, coalesce?: string): void {
  const label = `Change ${PLACEMENT_PARAMS.find((p) => p.key === key)?.label.toLowerCase() ?? 'placement'}`;
  docs.dispatch(setPlacement, { ids: [id], patch: { [key]: value }, label, coalesce });
}

export function beginPlacementDrag(id: Id, key: PlacementKey): void {
  docs.transaction.begin('Change placement', `placement:${id}:${key}`);
}

export function endPlacementDrag(): void {
  if (docs.transaction.active) docs.transaction.commit();
}

export function resetPlacement(id: Id): void {
  docs.dispatch(setPlacement, { ids: [id], patch: { ...ZERO_PATCH }, label: 'Reset placement' });
}

export function copyPlacementOf(id: Id): void {
  const attachment = character(id)?.attachment;
  if (!attachment) return;
  editor.set({ placementClipboard: copyPlacement(attachment) });
  editor.toast('Placement copied');
}

export function pastePlacement(id: Id): void {
  const clip = editor.get().placementClipboard;
  if (!clip || !character(id)?.attachment) return;
  const patch: PlacementPatch = {
    x: clip.offset[0], y: clip.offset[1], z: clip.offset[2], yaw: clip.rotationDeg.yaw, pitch: clip.rotationDeg.pitch, roll: clip.rotationDeg.roll,
  };
  docs.dispatch(setPlacement, { ids: [id], patch, label: 'Paste placement' });
}

/** followTarget off freezes the target's current world transform (later target motion is ignored). */
export function setFollow(id: Id, follow: boolean): void {
  const attachment = character(id)?.attachment;
  if (!attachment) return;
  const live = follow ? null : targetMatrixOf(attachment);
  docs.dispatch(setFollowTarget, { id, follow, ...(live ? { frozen: freezeFrame(live) } : {}) });
}
