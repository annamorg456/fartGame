// Predefined anchors (SPEC §8.1, §8.4, B10): where a character can sit, lie, lean or stand on furniture and rooms.
// An anchor is one input of the attachment model (§33.1): snapping sets `attachment = { target, anchor: id, … }` and the
// contact solver (contactSolver.ts) runs on top of the resolution. Pure data + math: no React, no scene graph.
import { Quaternion, Vector3 } from 'three';
import type { AttachmentPose, AttachmentTarget, AutoFrame } from './attachment/model.ts';

type Id = string;
type Vec3 = [number, number, number];

export const ANCHOR_TYPES = ['sit', 'sit_edge', 'lie_back', 'lie_side', 'lean', 'stand_facing', 'get_in_l', 'get_in_r', 'kneel_foot'] as const;
export type AnchorType = (typeof ANCHOR_TYPES)[number];

/**
 * Bed-action anchors (SPEC §28.4, BL2): floor spots beside a bed, facing it. Bed actions are authored in this frame
 * (the character root stands on it), so they are not offered for snapping and have no seat point or contact solve.
 */
export const BED_ACTION_ANCHOR_TYPES: readonly AnchorType[] = ['get_in_l', 'get_in_r'];
export const isBedActionAnchor = (type: AnchorType): boolean => type === 'get_in_l' || type === 'get_in_r';

/** Per pose family frame override (lying clips lie along different root axes, SPEC §8.1 `poses`). */
export interface AnchorFamilyFrame {
  position?: Vec3;
  rotationYDeg?: number;
  /** Tilt around the frame's left axis (positive raises the back end: heads onto pillows). */
  tiltDeg?: number;
}

/** A furniture or room anchor as stored in the manifest (asset `anchors`), local to the asset root. */
export interface AnchorDef {
  id: string;
  type: AnchorType;
  /** Where the seat point lands (on the surface). X = the sitter's left, Y up, Z = the front. */
  position: Vec3;
  /** Which way the character faces (0 = +Z). */
  rotationYDeg: number;
  /** Seat or mattress top (m, local). */
  surfaceHeight: number;
  /**
   * Distance from the anchor back to the backrest (or wall) plane. Lying on the back (follow-up #44, the head boxes):
   * the wall at the head end; the contact solver puts the neck on it, the head beyond it.
   */
  backrest?: { offset: number } | undefined;
  /** Allowed clip ids; the first is the default. */
  poses: string[];
  /** Two characters cannot be within this distance on one target. */
  occupancyRadius: number;
  /** Sit anchors: an under slot for a whoopee cushion (§23.2), separate from the character slot. */
  under?: boolean | undefined;
  /** The feet go to the floor (lean, stand facing): the anchor's height does not matter. */
  floor?: boolean | undefined;
  /**
   * Follow-up #41: lying on the floor with only the head inside a hollow prop (the head boxes); the lying fit leaves it.
   * The anchor's backrest is the notch wall, so the neck (not the chest) decides where the body lies.
   */
  headInside?: boolean | undefined;
  /** Follow-up #44: sit anchors, the sides with an armrest the sitter's forearm can rest on (X = the sitter's left). */
  armrests?: Array<'l' | 'r'> | undefined;
  families?: Record<string, AnchorFamilyFrame> | undefined;
}

/**
 * Where an anchor lives (SPEC §29.1): on furniture (B10; a room-owned or placed prop, or the room shell itself when
 * `id` is null) or on a character bone (stacking, S1). Only furniture parents are used in B10.
 */
export type AnchorParent = { type: 'furniture'; id: Id | null } | { type: 'character'; id: Id; bone: string };

/** Slots of one anchor: the character slot, plus the under slot on sit anchors (whoopee cushion, §23.2). */
export type AnchorSlot = 'character' | 'under';

/** Room-shell anchors (wall lean spots) are stored with this prefix on floor attachments (the room is not an entity). */
export const ROOM_ANCHOR_PREFIX = 'room:';

/** The default attachment pose family of each anchor type; the chosen clip's family wins when it has one. */
export const ANCHOR_FAMILY: Record<AnchorType, AttachmentPose> = {
  sit: 'sit',
  sit_edge: 'sit',
  lie_back: 'lay-back',
  lie_side: 'lay-side',
  lean: 'lean',
  stand_facing: 'stand-on',
  get_in_l: 'stand-on',
  get_in_r: 'stand-on',
  // BL3 (§38.3): kneeling at a bed's foot end, head and torso under the blanket.
  kneel_foot: 'kneel',
};

export const ANCHOR_LABELS: Record<AnchorType, string> = {
  sit: 'Sit',
  sit_edge: 'Sit on edge',
  lie_back: 'Lie',
  lie_side: 'Lie on side',
  lean: 'Lean',
  stand_facing: 'Stand facing',
  get_in_l: 'Get into bed (left)',
  get_in_r: 'Get into bed (right)',
  kneel_foot: 'Kneel at the foot (under the covers)',
};

export function slotsOf(anchor: Pick<AnchorDef, 'type' | 'under'>): AnchorSlot[] {
  const sit = anchor.type === 'sit' || anchor.type === 'sit_edge';
  return sit && anchor.under !== false ? ['character', 'under'] : ['character'];
}

/** The attachment target and anchor id that point at an anchor. */
export function anchorTarget(parent: AnchorParent, anchorId: string): { target: AttachmentTarget; anchor: string } {
  if (parent.type === 'character') return { target: { type: 'character', id: parent.id }, anchor: anchorId };
  if (parent.id === null) return { target: { type: 'floor' }, anchor: `${ROOM_ANCHOR_PREFIX}${anchorId}` };
  return { target: { type: 'object', id: parent.id }, anchor: anchorId };
}

/** True for attachments that use a predefined anchor (not 'auto'). */
export function isPredefined(anchor: string | undefined): boolean {
  return !!anchor && anchor !== 'auto';
}

/** The anchor id inside the asset's list (room anchors drop their prefix). */
export function anchorLocalId(anchor: string): string {
  return anchor.startsWith(ROOM_ANCHOR_PREFIX) ? anchor.slice(ROOM_ANCHOR_PREFIX.length) : anchor;
}

const DEG = Math.PI / 180;
const r4 = (v: number): number => {
  const x = Math.round(v * 10000) / 10000;
  return Object.is(x, -0) ? 0 : x;
};

/** The frame values of an anchor for a pose family (family overrides applied). */
export function anchorPlacement(anchor: AnchorDef, family: AttachmentPose): { position: Vec3; rotationYDeg: number; tiltDeg: number } {
  const o = anchor.families?.[family];
  return {
    position: o?.position ? [...o.position] : [...anchor.position],
    rotationYDeg: o?.rotationYDeg ?? anchor.rotationYDeg,
    tiltDeg: o?.tiltDeg ?? 0,
  };
}

/**
 * The anchor as an attach frame (§33.1: X = left, Y = normal, Z = forward) in the asset's local space. Tilt turns the
 * frame around its left axis (positive raises the back end, so a lying head rests higher on the pillow).
 */
export function anchorFrameFor(anchor: AnchorDef, family: AttachmentPose): AutoFrame {
  const { position, rotationYDeg, tiltDeg } = anchorPlacement(anchor, family);
  const yaw = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), rotationYDeg * DEG);
  const tilt = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), tiltDeg * DEG);
  const q = yaw.multiply(tilt);
  const up = new Vector3(0, 1, 0).applyQuaternion(q);
  const forward = new Vector3(0, 0, 1).applyQuaternion(q);
  return { position, normal: [r4(up.x), r4(up.y), r4(up.z)], forward: [r4(forward.x), r4(forward.y), r4(forward.z)] };
}

/** The anchor's surface height relative to its frame origin (the contact solver works in frame space). */
export function surfaceInFrame(anchor: AnchorDef, family: AttachmentPose): number {
  return anchor.surfaceHeight - anchorPlacement(anchor, family).position[1];
}

export interface ClipFamilyInfo {
  id: string;
  family?: string | undefined;
}

/** The pose family of a clip on this anchor: the clip's own family, else the anchor type's default. */
export function familyOnAnchor(anchor: AnchorDef, clip: ClipFamilyInfo | undefined): AttachmentPose {
  const family = clip?.family;
  const known: readonly string[] = [
    'sit', 'sit-cross-legged', 'sit-legs-dangling', 'crouch-inside', 'lay-back', 'lay-front', 'lay-side', 'kneel', 'stand-on', 'lean',
  ];
  return family && known.includes(family) ? (family as AttachmentPose) : ANCHOR_FAMILY[anchor.type];
}

/** The anchor's allowed clips that exist (for the sex), in the anchor's order; the first is the default. */
export function allowedClips(anchor: Pick<AnchorDef, 'poses'>, available: ReadonlySet<string>): string[] {
  return anchor.poses.filter((id) => available.has(id));
}

/** Minimal view of the document occupancy needs. */
export interface OccupancyDoc {
  entities: Record<Id, { kind: string; attachment?: { target: AttachmentTarget; anchor: string } | null }>;
}

/** Key of one anchor on one target ('<target>#<anchor id>'): the room shell is 'room'. */
export function anchorKey(target: AttachmentTarget, anchor: string): string {
  const owner = target.type === 'floor' ? 'room' : target.id;
  return `${owner}#${anchorLocalId(anchor)}`;
}

/** Characters on predefined anchors by anchor key (excluding `except`). */
export function occupants(doc: OccupancyDoc, except?: Id): Map<string, Id> {
  const out = new Map<string, Id>();
  for (const [id, entity] of Object.entries(doc.entities)) {
    if (id === except || entity.kind !== 'character' || !entity.attachment) continue;
    const { target, anchor } = entity.attachment;
    if (!isPredefined(anchor)) continue;
    if (target.type === 'floor' && !anchor.startsWith(ROOM_ANCHOR_PREFIX)) continue;
    out.set(anchorKey(target, anchor), id);
  }
  return out;
}

/** One anchor of one owner, with its local position (for occupancy distances on the same owner). */
export interface OwnedAnchor {
  /** 'room' or the owner entity id. */
  owner: string;
  anchor: AnchorDef;
}

/**
 * Free anchors: not taken by another character, and not within the occupancy radius of a taken anchor on the same owner
 * (a bed's edge seat and the lying spot next to it can block each other).
 */
export function freeAnchors<T extends OwnedAnchor>(all: readonly T[], taken: ReadonlySet<string>): T[] {
  const takenOn = new Map<string, AnchorDef[]>();
  for (const a of all) {
    if (!taken.has(`${a.owner}#${a.anchor.id}`)) continue;
    takenOn.set(a.owner, [...(takenOn.get(a.owner) ?? []), a.anchor]);
  }
  return all.filter((a) => {
    if (taken.has(`${a.owner}#${a.anchor.id}`)) return false;
    for (const other of takenOn.get(a.owner) ?? []) {
      const d = Math.hypot(a.anchor.position[0] - other.position[0], a.anchor.position[2] - other.position[2]);
      if (d < Math.min(a.anchor.occupancyRadius, other.occupancyRadius)) return false;
    }
    return true;
  });
}
