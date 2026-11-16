// Stacking actions (SPEC §29.2, S1). Dragging a free-standing character over another one highlights that character's
// free stack anchors near the pelvis (they win over furniture anchors in range: the bed under a lying character is
// not what you aim at); dropping snaps onto the hot one with its default pose, inside the drag's transaction, and a
// small popup at the cursor offers the anchor's other poses ("Sit on belly" / "Lie on top"). "Stack onto" from the
// context menu uses the same snap. A stack level is an attachment on the character (§33.1), so the furniture snap
// command, Placement and Detach all work on it.
import { setAttachmentPose } from '../document/commands/attachment.ts';
import { snapToAnchor } from '../document/commands/snapToAnchor.ts';
import { docs } from '../document/store.ts';
import type { CharacterEntity, Id } from '../document/types.ts';
import { type AttachmentPose, createAttachment, isAttachmentPose } from '../interaction/attachment/model.ts';
import { stackAnchorName, stackCandidates, stackOptionLabel, type StackAnchor, stackPoses, type StackWorldAnchor } from '../stacking/anchors.ts';
import { stackPoseFor } from '../stacking/seatPoints.ts';
import { stackRefusal } from '../stacking/solver.ts';
import { freeStackAnchors, stackAnchorOf, stackAnchorsOf } from '../viewport/anchors/stackWorld.ts';
import { clearDragSnap, clipsForSex, dropDragSnap, pelvisOf, updateDragSnap } from './anchorActions.ts';
import { familyClip } from './attachmentActions.ts';
import { editor, type StackHighlight } from './editorStore.ts';

const doc = () => docs.store.getState().doc;

function character(id: Id): CharacterEntity | undefined {
  const entity = doc().entities[id];
  return entity?.kind === 'character' ? entity : undefined;
}

const pointer = { x: 0, y: 0, listening: false };

/** The cursor position for the pose popup (the drop happens on pointer-up, wherever the cursor is). */
function trackPointer(): void {
  if (pointer.listening || typeof window === 'undefined') return;
  pointer.listening = true;
  window.addEventListener('pointermove', (e) => {
    pointer.x = e.clientX;
    pointer.y = e.clientY;
  }, { passive: true });
}

/** The clip of a pose family for a character, or null when none is installed for its sex. */
function clipFor(self: CharacterEntity, pose: AttachmentPose): string | null {
  const clip = familyClip(pose, self.source.sex);
  return clipsForSex(self.source.sex).has(clip) ? clip : null;
}

function name(id: Id): string {
  return doc().entities[id]?.name ?? 'someone';
}

function stackHighlight(a: StackWorldAnchor): StackHighlight {
  return {
    key: `${a.characterId}#${a.anchor.id}`, label: `${stackAnchorName(a.anchor.id)} · ${name(a.characterId)}`,
    position: a.world, normal: a.normal, forward: a.forward,
  };
}

let hot: StackWorldAnchor | null = null;

/** Stack anchors near the dragged character's pelvis (highlights); true when one is in range (it beats furniture). */
function updateStackDrag(id: Id): boolean {
  trackPointer();
  const self = character(id);
  const pelvis = pelvisOf(id);
  if (!self || self.attachment || !pelvis) {
    clearStackDrag();
    return false;
  }
  const playable = (a: StackWorldAnchor): boolean => stackPoseFor(a.anchor, (p) => clipFor(self, p) !== null) !== null;
  const near = stackCandidates(freeStackAnchors(doc(), id).filter(playable), pelvis);
  hot = near[0] ?? null;
  // Re-published on every move even when the same anchors are near: they ride the base's breathing.
  if (near.length > 0) editor.set({ stackHighlights: { characterId: id, anchors: near.map(stackHighlight) } });
  else if (editor.get().stackHighlights) editor.set({ stackHighlights: null });
  return hot !== null;
}

function clearStackDrag(): void {
  hot = null;
  if (editor.get().stackHighlights) editor.set({ stackHighlights: null });
}

/** Every gizmo move of a free-standing character: stack anchors first, else the furniture anchors (B10). */
export function updateCharacterDrag(id: Id): void {
  if (updateStackDrag(id)) clearDragSnap();
  else updateDragSnap(id);
}

export function cancelCharacterDrag(): void {
  clearStackDrag();
  clearDragSnap();
}

/** Drop at the end of a gizmo drag: onto the hot stack anchor (then the pose popup), else the hot furniture anchor. */
export function dropCharacterDrag(id: Id): boolean {
  const target = hot;
  clearStackDrag();
  if (!target) return dropDragSnap(id);
  clearDragSnap();
  const ok = stackOnto(id, target.characterId, target.anchor.id);
  if (ok) openStackChoice(id, pointer.x, pointer.y);
  return ok;
}

/** Puts `id` on `lowerId`'s anchor (one command) with `pose` when allowed, else the anchor's default pose. */
export function stackOnto(id: Id, lowerId: Id, anchorId: string, pose?: AttachmentPose | null): boolean {
  const self = character(id);
  if (!self) return false;
  const refusal = stackRefusal(doc(), id, lowerId);
  if (refusal) {
    editor.toast(refusal, 'error');
    return false;
  }
  const anchor = stackAnchorsOf(doc(), lowerId).find((a) => a.id === anchorId);
  const chosen = anchor ? stackPoseFor(anchor, (p) => clipFor(self, p) !== null, pose) : null;
  const clipId = chosen ? clipFor(self, chosen) : null;
  if (!anchor || !chosen || !clipId) {
    editor.toast('No pose for this spot is installed', 'error');
    return false;
  }
  const attachment = { ...createAttachment({ type: 'character', id: lowerId }, chosen, undefined, anchor.id), clipId };
  const before = JSON.stringify(self.attachment ?? null);
  const label = `${stackOptionLabel(anchor.id, chosen)} · ${name(lowerId)}`;
  docs.dispatch(snapToAnchor, { id, attachment, clipId, label });
  const changed = JSON.stringify(character(id)?.attachment ?? null) !== before;
  if (!changed) editor.toast('That spot is taken', 'error');
  return changed;
}

/** The anchor a stacked character is on, or null. */
function currentAnchor(id: Id): StackAnchor | null {
  const attachment = character(id)?.attachment;
  return attachment ? stackAnchorOf(doc(), attachment) : null;
}

/** Opens the pose popup for a stacked character when its anchor offers more than one playable pose. */
export function openStackChoice(id: Id, x: number, y: number): void {
  const self = character(id);
  const attachment = self?.attachment;
  const anchor = currentAnchor(id);
  if (!self || !attachment || attachment.target.type !== 'character' || !anchor) return;
  const options = stackPoses(anchor).filter((p) => clipFor(self, p) !== null).map((pose) => ({ pose, label: stackOptionLabel(anchor.id, pose) }));
  if (options.length < 2) return;
  editor.set({
    stackChoice: { characterId: id, x, y, title: `On ${name(attachment.target.id)}'s ${stackAnchorName(anchor.id)}`, current: attachment.pose, options },
  });
}

export function closeStackChoice(): void {
  if (editor.get().stackChoice) editor.set({ stackChoice: null });
}

/** The popup's choice: switch the stacked character's pose in place (the anchor stays; one command). */
export function chooseStackPose(id: Id, pose: string): void {
  closeStackChoice();
  const self = character(id);
  if (!self?.attachment || !isAttachmentPose(pose) || self.attachment.pose === pose) return;
  const clipId = clipFor(self, pose);
  if (!clipId) return;
  docs.dispatch(setAttachmentPose, { id, pose, clipId });
}

/** "Stack onto" entries for the context menu: every free anchor of `lowerId` × its playable poses. */
export function stackMenuOptions(id: Id, lowerId: Id): Array<{ anchorId: string; pose: AttachmentPose; label: string }> {
  const self = character(id);
  if (!self || stackRefusal(doc(), id, lowerId)) return [];
  const free = new Set(freeStackAnchors(doc(), id).filter((a) => a.characterId === lowerId).map((a) => a.anchor.id));
  const out: Array<{ anchorId: string; pose: AttachmentPose; label: string }> = [];
  for (const anchor of stackAnchorsOf(doc(), lowerId)) {
    if (!free.has(anchor.id)) continue;
    for (const pose of stackPoses(anchor)) if (clipFor(self, pose)) out.push({ anchorId: anchor.id, pose, label: stackOptionLabel(anchor.id, pose) });
  }
  return out;
}

/**
 * ATT2's actions on a character target (SPEC §33.3: "the nearest stack anchor if it fits"): the free anchor offering
 * one of `poses` nearest to `from` (the clicked point or the pelvis), snapped with the first such pose. False when
 * none fits (the caller falls back to the auto frame on the bone under the hit).
 */
export function stackForAction(id: Id, lowerId: Id, poses: readonly AttachmentPose[], from: [number, number, number] | null): boolean {
  const self = character(id);
  if (!self || stackRefusal(doc(), id, lowerId)) return false;
  const origin = from ?? pelvisOf(id);
  let best: { anchor: StackWorldAnchor; pose: AttachmentPose; d: number } | null = null;
  for (const a of freeStackAnchors(doc(), id)) {
    if (a.characterId !== lowerId) continue;
    const pose = stackPoses(a.anchor).find((p) => poses.includes(p) && clipFor(self, p) !== null);
    if (!pose) continue;
    const d = origin ? Math.hypot(a.world[0] - origin[0], a.world[1] - origin[1], a.world[2] - origin[2]) : 0;
    if (!best || d < best.d) best = { anchor: a, pose, d };
  }
  return best ? stackOnto(id, lowerId, best.anchor.anchor.id, best.pose) : false;
}
