// Attachment space in the live scene (SPEC §33.1–§33.2): the target's world matrix (prop root, character root or
// bone, the floor), the attach frame, and the resolved root of every attached character. Used by AttachmentSync (every
// frame), the attachment gizmo (pivot and axes) and the attach/detach actions. No React.
import { Box3, Matrix4, Mesh, type Object3D, Vector3 } from 'three';
import type { CharacterEntity, SceneDoc } from '../../document/types.ts';
import type { Attachment, AttachmentTarget, AutoFrame } from '../../interaction/attachment/model.ts';
import { attachSpace, effectiveTarget, resolveCharacterRoot } from '../../interaction/attachment/resolve.ts';
import { docs } from '../../document/store.ts';
import { isBedActionAnchor } from '../../interaction/anchors.ts';
import { anchorOf, contactOf, predefinedFrame } from '../anchors/anchorWorld.ts';
import { stackContactOf, stackFrameOf } from '../anchors/stackWorld.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';
import { rootOf } from '../objects.ts';

type Vec3 = [number, number, number];

const IDENTITY = new Matrix4();

/** Seat points used until a character's body is built (pelvis height of an average adult, feet for stand-on). */
const FALLBACK_SEAT: Vec3 = [0, 0.9, 0];

/** The target's live world matrix (scale included), or null when the target is not in the scene. */
export function liveTargetMatrix(target: AttachmentTarget, bone?: string): Matrix4 | null {
  if (target.type === 'floor') return IDENTITY.clone();
  if (target.type === 'character' && bone) {
    const node = characterRuntimes.get(target.id)?.boneWorld(bone);
    if (node) {
      node.updateWorldMatrix(true, false);
      return node.matrixWorld.clone();
    }
  }
  const root = rootOf(target.id);
  if (!root) return null;
  root.updateWorldMatrix(true, false);
  return root.matrixWorld.clone();
}

/**
 * The attach frame in target space: the auto frame, the predefined anchor's frame (furniture and rooms, B10), or a
 * stack anchor's frame in its bone's space (S1: `frame.bone`).
 */
export function attachFrameOf(attachment: Attachment): AutoFrame | null {
  const doc = docs.store.getState().doc;
  return attachment.autoFrame ?? predefinedFrame(doc, attachment) ?? stackFrameOf(doc, attachment);
}

/** The target's live world matrix for an attachment: the frame's bone on character targets (auto frames, stack anchors). */
export function targetMatrixOf(attachment: Attachment, frame: AutoFrame | null = attachFrameOf(attachment)): Matrix4 | null {
  return liveTargetMatrix(attachment.target, frame?.bone);
}

/**
 * The correction on top of a predefined anchor, in attach-frame space: the furniture contact solver (§8.3), or the stack
 * level's body-shape compensation (§29.4) on a character. Undefined for auto frames.
 */
function anchorContact(entity: CharacterEntity, attachment: Attachment, target: Matrix4, frame: AutoFrame | null): Vec3 | undefined {
  if (!frame || attachment.autoFrame) return undefined;
  const doc = docs.store.getState().doc;
  if (attachment.target.type === 'character') return stackContactOf(doc, entity);
  return contactOf(doc, entity, attachSpace(target, frame));
}

/**
 * Attachment space in world (the frame the Placement offset is expressed in), or null when the target is missing. With
 * the character, the contact correction of a predefined anchor (§8.3) is included, so the gizmo pivots on the seat.
 */
export function attachmentSpaceOf(attachment: Attachment, entity?: CharacterEntity): Matrix4 | null {
  const frame = attachFrameOf(attachment);
  const live = targetMatrixOf(attachment, frame);
  if (!live) return null;
  const target = effectiveTarget(attachment, live);
  const space = attachSpace(target, frame);
  if (!entity) return space;
  const [x, y, z] = anchorContact(entity, attachment, target, frame) ?? [0, 0, 0];
  return space.multiply(new Matrix4().makeTranslation(x, y, z));
}

export function seatPointOf(entity: CharacterEntity): Vec3 {
  // BL2: bed actions are authored with the root on the get-in anchor, whatever clip plays.
  const def = entity.attachment ? anchorOf(docs.store.getState().doc, entity.attachment) : null;
  if (def && isBedActionAnchor(def.type)) return [0, 0, 0];
  const runtime = characterRuntimes.get(entity.id);
  const pose = entity.attachment?.pose ?? 'sit';
  if (runtime) return runtime.seatPoint(pose);
  return pose === 'stand-on' ? [0, 0, 0] : FALLBACK_SEAT;
}

/** The resolved root world matrix of an attached character, or null (not attached, target missing). */
export function resolvedRoot(entity: CharacterEntity): Matrix4 | null {
  const attachment = entity.attachment;
  if (!attachment) return null;
  const frame = attachFrameOf(attachment);
  const live = targetMatrixOf(attachment, frame);
  if (!live) return null;
  const target = effectiveTarget(attachment, live);
  const contact = anchorContact(entity, attachment, target, frame);
  return resolveCharacterRoot({ target, frame, placement: attachment, seatPoint: seatPointOf(entity), contact });
}

/** Bounding box of an object's meshes in the object's own (unscaled-by-parent) local space. */
export function localBounds(root: Object3D): Box3 {
  root.updateWorldMatrix(true, true);
  const inverse = new Matrix4().copy(root.matrixWorld).invert();
  const box = new Box3();
  const m = new Matrix4();
  root.traverse((node) => {
    if (!(node instanceof Mesh) || !node.visible) return;
    const geometry = node.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    if (!geometry.boundingBox) return;
    box.union(geometry.boundingBox.clone().applyMatrix4(m.multiplyMatrices(inverse, node.matrixWorld)));
  });
  return box;
}

/** World center and horizontal half-size of a target (detach spot), or null. */
export function targetFootprint(target: AttachmentTarget): { center: Vec3; radius: number } | null {
  if (target.type === 'floor') return null;
  const root = rootOf(target.id);
  if (!root) return null;
  const box = new Box3().setFromObject(root);
  if (box.isEmpty()) return null;
  const c = box.getCenter(new Vector3());
  const size = box.getSize(new Vector3());
  return { center: [c.x, c.y, c.z], radius: Math.max(size.x, size.z) / 2 };
}

/** Every attached character's resolved root in world, read back as a plain position (for actions). */
export function worldPositionOf(entity: CharacterEntity): Vec3 {
  const m = resolvedRoot(entity);
  if (!m) return [...entity.transform.position];
  const p = new Vector3().setFromMatrixPosition(m);
  return [p.x, p.y, p.z];
}

export function docCharacter(doc: SceneDoc, id: string): CharacterEntity | undefined {
  const entity = doc.entities[id];
  return entity?.kind === 'character' ? entity : undefined;
}
