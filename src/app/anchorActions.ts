// Furniture snapping actions (SPEC §8.2, B10). While a free-standing character is dragged with the gizmo, the free anchors
// within 0.6 m of its pelvis highlight (the nearest is hot); dropping on the hot one runs the compound snap command inside
// the drag's transaction, so the move and the snap undo as one step. "Sit on" a piece of furniture picks the nearest
// free anchor (a taken seat sends the character to the next free one).
import { Vector3 } from 'three';
import { clipHasSex } from '../animation/clips/catalog.ts';
import { setAttachmentPose } from '../document/commands/attachment.ts';
import { snapToAnchor } from '../document/commands/snapToAnchor.ts';
import { docs } from '../document/store.ts';
import type { CharacterEntity, Id, Vec3 } from '../document/types.ts';
import { allowedClips, ANCHOR_LABELS, anchorKey, anchorTarget, familyOnAnchor } from '../interaction/anchors.ts';
import { nearestFree, snapAttachment, snapCandidates, type WorldAnchor } from '../interaction/snap.ts';
import { anchorOf, freeWorldAnchors } from '../viewport/anchors/anchorWorld.ts';
import { rootOf } from '../viewport/objects.ts';
import { characterRuntimes } from '../viewport/views/characterRuntimes.ts';
import { useAssets } from './assets.ts';
import { editor, type SnapHighlight } from './editorStore.ts';

const doc = () => docs.store.getState().doc;

function character(id: Id): CharacterEntity | undefined {
  const entity = doc().entities[id];
  return entity?.kind === 'character' ? entity : undefined;
}

/** Clip ids installed for a sex (the Pose grid's library). */
export function clipsForSex(sex: 'female' | 'male'): Set<string> {
  const registry = useAssets.getState().registry;
  return new Set((registry?.ofType('clip') ?? []).filter((e) => clipHasSex(e, sex)).map((e) => e.id));
}

function clipFamily(clipId: string): string | undefined {
  return useAssets.getState().registry?.get(clipId)?.clip?.family;
}

/** The pelvis in world (drag highlights measure from it), or the root plus an average pelvis height. */
export function pelvisOf(id: Id): Vec3 | null {
  const bone = characterRuntimes.get(id)?.boneWorld('pelvis');
  const v = new Vector3();
  if (bone) {
    bone.getWorldPosition(v);
    return [v.x, v.y, v.z];
  }
  const root = rootOf(id);
  if (!root) return null;
  root.getWorldPosition(v);
  return [v.x, v.y + 0.9, v.z];
}

function ownerName(anchor: WorldAnchor): string {
  if (anchor.parent.type === 'furniture' && anchor.parent.id === null) return 'the wall';
  return doc().entities[anchor.owner]?.name ?? 'furniture';
}

function highlight(a: WorldAnchor): SnapHighlight {
  const { anchor: id } = anchorTarget(a.parent, a.anchor.id);
  const target = a.parent.type === 'furniture' && a.parent.id === null ? { type: 'floor' as const } : { type: 'object' as const, id: a.owner };
  return {
    key: anchorKey(target, id), label: `${ANCHOR_LABELS[a.anchor.type]} · ${ownerName(a)}`,
    position: a.world, forward: a.forward, type: a.anchor.type,
  };
}

let hot: WorldAnchor | null = null;

/** Called on every gizmo move of a free-standing character: recompute the highlighted anchors. */
export function updateDragSnap(id: Id): void {
  const self = character(id);
  const pelvis = pelvisOf(id);
  if (!self || self.attachment || !pelvis) {
    clearDragSnap();
    return;
  }
  const available = clipsForSex(self.source.sex);
  const free = freeWorldAnchors(doc(), id).filter((a) => allowedClips(a.anchor, available).length > 0);
  const { near } = snapCandidates(free, pelvis);
  hot = near[0] ?? null;
  const current = editor.get().snapHighlights;
  const next = near.map(highlight);
  const same = current?.characterId === id && current.anchors.length === next.length
    && current.anchors.every((h, i) => h.key === next[i]?.key);
  if (!same) editor.set({ snapHighlights: next.length > 0 ? { characterId: id, anchors: next } : null });
}

export function clearDragSnap(): void {
  hot = null;
  if (editor.get().snapHighlights) editor.set({ snapHighlights: null });
}

/** Snap a character onto an anchor (one command): the anchor's default pose, or `clipId` when it is allowed. */
export function snapCharacterTo(id: Id, anchor: WorldAnchor, clipId?: string, keepPosition?: Vec3): boolean {
  const self = character(id);
  if (!self) return false;
  const allowed = allowedClips(anchor.anchor, clipsForSex(self.source.sex));
  const clip = clipId && allowed.includes(clipId) ? clipId : allowed[0];
  if (!clip) {
    editor.toast('No pose for this spot is installed', 'error');
    return false;
  }
  const attachment = snapAttachment(anchor.parent, anchor.anchor, { id: clip, family: clipFamily(clip) });
  const before = JSON.stringify(character(id)?.attachment ?? null);
  const label = `${ANCHOR_LABELS[anchor.anchor.type]} on ${ownerName(anchor)}`;
  docs.dispatch(snapToAnchor, { id, attachment, clipId: clip, label, ...(keepPosition ? { position: keepPosition } : {}) });
  return JSON.stringify(character(id)?.attachment ?? null) !== before;
}

/** Drop at the end of a gizmo drag (inside its transaction): snaps onto the hot anchor, if any. */
export function dropDragSnap(id: Id): boolean {
  const target = hot;
  clearDragSnap();
  if (!target) return false;
  return snapCharacterTo(id, target);
}

/**
 * Sit / lie / lean on a piece of furniture (or the room's walls when `ownerId` is null): the nearest free anchor to the
 * character. Returns false when the target has no free anchor (the caller falls back to the ATT1 top-center attach).
 */
export function snapToNearestFree(id: Id, ownerId: Id | null): boolean {
  const self = character(id);
  const from = pelvisOf(id);
  if (!self || !from) return false;
  const available = clipsForSex(self.source.sex);
  const owner = ownerId ?? 'room';
  const all = freeWorldAnchors(doc(), id).filter((a) => a.owner === owner);
  const pick = nearestFree(all, from, (a) => allowedClips(a.anchor, available).length > 0);
  if (!pick) return false;
  return snapCharacterTo(id, pick);
}

/** True when the object has predefined anchors (furniture with seats, beds, the mirror). */
export function hasAnchors(entityId: Id): boolean {
  const entity = doc().entities[entityId];
  if (entity?.kind !== 'prop') return false;
  return (useAssets.getState().registry?.get(entity.assetId)?.anchors?.length ?? 0) > 0;
}

/** Pose grid on an anchor (§8.2): only the anchor's poses; the clip's family comes with it (one command). */
export function changeAnchorClip(id: Id, clipId: string): void {
  const self = character(id);
  const attachment = self?.attachment;
  if (!self || !attachment) return;
  const def = anchorOf(doc(), attachment);
  if (!def || !def.poses.includes(clipId)) return;
  const pose = familyOnAnchor(def, { id: clipId, family: clipFamily(clipId) });
  docs.dispatch(setAttachmentPose, { id, pose, clipId });
}
