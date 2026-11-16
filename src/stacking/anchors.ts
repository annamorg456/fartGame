// Stack anchors (SPEC §29.1, S1): the predefined anchors of a character, declared per stackable base pose in the clip
// metadata (§30.3, B9: `clip.anchors`, a bone, an offset and a rotation in bone space with Y = surface normal and
// Z = forward). A stack level is an ATT1 attachment whose target is the character and whose anchor is one of these ids
// (§33.1), so Placement works on every level. Pure: three.js math only, no scene graph, no React.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { type AttachmentPose, type AutoFrame, isAttachmentPose, POSE_LABELS } from '../interaction/attachment/model.ts';
import { attachSpace } from '../interaction/attachment/resolve.ts';

type Id = string;
type Vec3 = [number, number, number];

/** A stack anchor as stored in the clip manifest (`clip.anchors[]`). */
export interface StackAnchor {
  id: string;
  /** The bone the anchor rides on (the base breathes, struggles and reacts; the anchor follows). */
  bone: string;
  /** Bone-space offset of the anchor point (on the body surface of the nominal body). */
  offset: Vec3;
  /** Bone-space rotation [x, y, z, w]: the frame's Y is the surface normal, Z the upper character's facing. */
  rotation: [number, number, number, number];
  /** Attachment pose families allowed on it; the first is the default. */
  poses: string[];
  /** Height of the anchor above the floor in the authored pose, per sex (stack height math, S2). */
  supportHeight: { female?: number | undefined; male?: number | undefined };
  /** Occupancy radius (m). */
  radius: number;
}

/** Horizontal distance from the dragged character's pelvis within which a stack anchor highlights (tighter than
 *  furniture's 0.6 m, so characters standing side by side do not snap onto each other's shoulders). */
export const STACK_SNAP_RADIUS = 0.4;

const r4 = (v: number): number => {
  const x = Math.round(v * 10000) / 10000;
  return Object.is(x, -0) ? 0 : x;
};

/** The anchor as an attach frame in its bone's space (X = left, Y = normal, Z = forward, §33.1), with the bone. */
export function stackAnchorFrame(anchor: Pick<StackAnchor, 'bone' | 'offset' | 'rotation'>): AutoFrame {
  const q = new Quaternion(...anchor.rotation);
  if (q.lengthSq() < 1e-12) q.identity();
  q.normalize();
  const up = new Vector3(0, 1, 0).applyQuaternion(q);
  const forward = new Vector3(0, 0, 1).applyQuaternion(q);
  return {
    position: [...anchor.offset], normal: [r4(up.x), r4(up.y), r4(up.z)], forward: [r4(forward.x), r4(forward.y), r4(forward.z)],
    bone: anchor.bone,
  };
}

/** The anchor in world: the bone's world matrix (scale removed) × the anchor frame. */
export function stackAnchorWorld(boneWorld: Matrix4, anchor: Pick<StackAnchor, 'bone' | 'offset' | 'rotation'>, out = new Matrix4()): Matrix4 {
  return attachSpace(boneWorld, stackAnchorFrame(anchor), out);
}

/** The pose families of an anchor that are real attachment poses, in the anchor's order (the first is the default). */
export function stackPoses(anchor: Pick<StackAnchor, 'poses'>): AttachmentPose[] {
  return anchor.poses.filter(isAttachmentPose);
}

const ANCHOR_NAMES: Record<string, string> = {
  belly: 'belly', chest: 'chest', back: 'back', lower_back: 'lower back', hip_side: 'hip', lap: 'lap', shoulders: 'shoulders',
  piggyback: 'back',
};

/** Popup labels for the usual anchor + pose pairs (§29.1 table); others fall back to "<pose> on <anchor>". */
const OPTION_LABELS: Record<string, string> = {
  'belly|sit': 'Sit on belly',
  'belly|lay-front': 'Lie on top',
  'chest|lay-back': 'Lie across (on back)',
  'chest|lay-front': 'Lie across (face down)',
  'back|sit': 'Sit on back',
  'back|lay-front': 'Lie on top',
  'lower_back|sit': 'Sit on lower back',
  'hip_side|lay-back': 'Lie across hip',
  'hip_side|lean': 'Lean on hip',
  'lap|sit': 'Sit on lap',
  'shoulders|sit': 'Sit on shoulders',
  'piggyback|sit': 'Piggyback',
};

export function stackAnchorName(anchorId: string): string {
  return ANCHOR_NAMES[anchorId] ?? anchorId.replace(/_/g, ' ');
}

/** "Sit on belly", "Lie on top", … */
export function stackOptionLabel(anchorId: string, pose: AttachmentPose): string {
  return OPTION_LABELS[`${anchorId}|${pose}`] ?? `${POSE_LABELS[pose]} on ${stackAnchorName(anchorId)}`;
}

/** One anchor of one character, placed in world for the drag highlights. */
export interface StackWorldAnchor {
  /** The character carrying the anchor. */
  characterId: Id;
  anchor: StackAnchor;
  world: Vec3;
  normal: Vec3;
  forward: Vec3;
}

/** World point, normal and facing of an anchor from its bone's world matrix. */
export function placeStackAnchor(characterId: Id, anchor: StackAnchor, boneWorld: Matrix4): StackWorldAnchor {
  const m = stackAnchorWorld(boneWorld, anchor);
  const p = new Vector3().setFromMatrixPosition(m);
  const e = m.elements;
  const normal = new Vector3(e[4], e[5], e[6]).normalize();
  const forward = new Vector3(e[8], e[9], e[10]).normalize();
  return { characterId, anchor, world: [p.x, p.y, p.z], normal: [normal.x, normal.y, normal.z], forward: [forward.x, forward.y, forward.z] };
}

/**
 * Stack anchors near the dragged character's pelvis, nearest first (horizontal distance, like furniture snapping;
 * height breaks ties so the anchor nearer in height wins between a lap and the shoulders above it).
 */
export function stackCandidates<T extends Pick<StackWorldAnchor, 'world' | 'characterId' | 'anchor'>>(
  all: readonly T[], pelvis: Vec3, radius = STACK_SNAP_RADIUS,
): T[] {
  return all
    .map((a) => ({ a, d: Math.hypot(a.world[0] - pelvis[0], a.world[2] - pelvis[2]), dy: Math.abs(a.world[1] - pelvis[1]) }))
    .filter((x) => x.d <= radius)
    .sort((x, y) => x.d + 0.25 * x.dy - (y.d + 0.25 * y.dy) || `${x.a.characterId}#${x.a.anchor.id}`.localeCompare(`${y.a.characterId}#${y.a.anchor.id}`))
    .map((x) => x.a);
}

/** Minimal clip view for finding an anchor's definition when the target's current clip does not declare it. */
export interface ClipAnchors {
  id: string;
  anchors?: readonly StackAnchor[] | undefined;
}

/**
 * The definition of anchor `anchorId` on a character: the clip it plays now first, then its document clip, then any clip
 * that declares an anchor with that id (so a level keeps a sane frame while the base crossfades to another pose).
 */
export function findStackAnchor(anchorId: string, preferred: ReadonlyArray<ClipAnchors | undefined>, all: readonly ClipAnchors[] = []): StackAnchor | null {
  for (const clip of preferred) {
    const hit = clip?.anchors?.find((a) => a.id === anchorId);
    if (hit) return hit;
  }
  for (const clip of all) {
    const hit = clip.anchors?.find((a) => a.id === anchorId);
    if (hit) return hit;
  }
  return null;
}
