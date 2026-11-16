// Predefined anchors in the live scene (SPEC §8, B10): the manifest anchors of furniture props and the room shell, their
// world placement (drag highlights, nearest free seat), the frame an attachment on one resolves against, and the
// contact correction (contactSolver.ts) from the character's measured markers. No React.
import { Matrix4, Vector3 } from 'three';
import { useAssets } from '../../app/assets.ts';
import type { CharacterEntity, SceneDoc } from '../../document/types.ts';
import {
  type AnchorDef, anchorFrameFor, anchorLocalId, anchorPlacement, freeAnchors, isBedActionAnchor, isPredefined, occupants, ROOM_ANCHOR_PREFIX,
  surfaceInFrame,
} from '../../interaction/anchors.ts';
import type { Attachment, AutoFrame } from '../../interaction/attachment/model.ts';
import { attachSpace } from '../../interaction/attachment/resolve.ts';
import { solveContact } from '../../interaction/contactSolver.ts';
import type { WorldAnchor } from '../../interaction/snap.ts';
import { rootOf } from '../objects.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';
import { seatFrontOf } from './seatFront.ts';
import { softSinkFor } from '../soft/softSink.ts';

type Vec3 = [number, number, number];

const IDENTITY = new Matrix4();

function anchorsOfAsset(assetId: string | undefined): readonly AnchorDef[] {
  if (!assetId) return [];
  return useAssets.getState().registry?.get(assetId)?.anchors ?? [];
}

/** The anchor definition an attachment points at, or null ('auto', unknown id, missing target). */
export function anchorOf(doc: SceneDoc, attachment: Pick<Attachment, 'target' | 'anchor'>): AnchorDef | null {
  const { target, anchor } = attachment;
  if (!isPredefined(anchor)) return null;
  let assetId: string | undefined;
  if (target.type === 'floor') {
    if (!anchor.startsWith(ROOM_ANCHOR_PREFIX)) return null;
    assetId = doc.room?.assetId;
  } else if (target.type === 'object') {
    const entity = doc.entities[target.id];
    assetId = entity?.kind === 'prop' ? entity.assetId : undefined;
  } else {
    return null; // Stack anchors on characters (S1) are not furniture anchors: stackWorld.ts.
  }
  const id = anchorLocalId(anchor);
  return anchorsOfAsset(assetId).find((a) => a.id === id) ?? null;
}

/** The predefined anchor's frame (target space) for the attachment's pose family, or null. */
export function predefinedFrame(doc: SceneDoc, attachment: Attachment): AutoFrame | null {
  const def = anchorOf(doc, attachment);
  return def ? anchorFrameFor(def, attachment.pose) : null;
}

/** Every anchor in the scene, placed in world (furniture props with anchors, then the room shell's wall spots). */
export function worldAnchors(doc: SceneDoc): WorldAnchor[] {
  const out: WorldAnchor[] = [];
  const add = (owner: string, parentId: string | null, matrix: Matrix4, defs: readonly AnchorDef[]): void => {
    for (const anchor of defs) {
      if (isBedActionAnchor(anchor.type)) continue; // BL2: bed actions place characters there, snapping does not.
      const family = anchor.type === 'lie_back' ? 'lay-back' : anchor.type === 'lean' ? 'lean' : 'sit';
      const space = attachSpace(matrix, anchorFrameFor(anchor, family));
      const p = new Vector3().setFromMatrixPosition(space);
      if (anchor.floor) p.y = 0;
      const f = new Vector3(0, 0, 1).transformDirection(space);
      f.y = 0;
      if (f.lengthSq() < 1e-8) f.set(0, 0, 1);
      f.normalize();
      out.push({ parent: { type: 'furniture', id: parentId }, owner, anchor, world: [p.x, p.y, p.z], forward: [f.x, 0, f.z] });
    }
  };
  for (const id of doc.order) {
    const entity = doc.entities[id];
    if (entity?.kind !== 'prop' || !entity.visible) continue;
    const defs = anchorsOfAsset(entity.assetId);
    const root = rootOf(id);
    if (defs.length === 0 || !root) continue;
    root.updateWorldMatrix(true, false);
    add(id, id, root.matrixWorld, defs);
  }
  if (doc.room) add('room', null, IDENTITY, anchorsOfAsset(doc.room.assetId));
  return out;
}

/** Anchors no other character holds (occupancy, §8.1), excluding `self` from the occupants. */
export function freeWorldAnchors(doc: SceneDoc, self?: string): WorldAnchor[] {
  const taken = new Set(occupants(doc, self).keys());
  return freeAnchors(worldAnchors(doc), taken);
}

/**
 * The contact correction of a character on a predefined anchor (attach-frame space, applied before the Placement
 * offset), from its cached markers. Zero for auto attachments or before the body is built. `space` is the attachment
 * space in world (target × frame), used for the floor height.
 */
export function contactOf(doc: SceneDoc, entity: CharacterEntity, space: Matrix4): Vec3 {
  const attachment = entity.attachment;
  if (!attachment) return [0, 0, 0];
  const def = anchorOf(doc, attachment);
  const runtime = characterRuntimes.get(entity.id);
  if (!def || !runtime || isBedActionAnchor(def.type)) return [0, 0, 0];
  const family = attachment.pose;
  const seat = runtime.seatPoint(family);
  const inputs = runtime.seatInputs(family);
  const origin = new Vector3().setFromMatrixPosition(space);
  const up = new Vector3(0, 1, 0).transformDirection(space);
  const floorInFrame = up.y > 0.2 ? -origin.y / up.y : 0;
  // Seats: the front edge keeps the knees in front of the cushion (deep couches).
  const seated = (def.type === 'sit' || def.type === 'sit_edge') && !def.floor;
  const front = seated ? seatFrontOf(entity.id, attachment, space, runtime.height) ?? undefined : undefined;
  return solveContact({
    type: def.type, family, surface: surfaceInFrame(def, family), backrest: def.backrest?.offset, floor: def.floor, front,
    // FLESH1 (SPEC §39.2): the seat presses into the glutes (compression) instead of the fixed 1 cm sink; QR8
    // (§43.8): a soft cushion, mattress or bean bag gives way by the body's weight on top of that.
    floorInFrame, seat, inputs, sink: runtime.seatSink + softSinkFor(doc, entity, def), tiltDeg: anchorPlacement(def, family).tiltDeg,
  });
}
