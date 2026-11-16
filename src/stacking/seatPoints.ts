// Seat points of the upper character on a stack anchor (SPEC §29.1, §29.3): which body point touches the character
// below for each upper pose, and which proxy capsule stands for it in the body-shape compensation (§29.4).
// The point itself is ATT1's measured seat point (interaction/attachment/seatPoints.ts, cached per clip and body by the
// runtime): pelvis for sitting, the back for lying on the back, the chest for lying face down on top. Poses measured
// on the mesh markers are already compensated for the upper body's shape; the others (the clip's nominal point) get
// the radius difference of their capsule. Pure: no three.js, no React.
import type { AttachmentPose } from '../interaction/attachment/model.ts';
import { stackPoses, type StackAnchor } from './anchors.ts';

/** The upper body's proxy capsule (§28.3 ids) at the seat point of each pose. */
export const SEAT_CAPSULE: Record<AttachmentPose, string | null> = {
  sit: 'pelvis',
  'sit-cross-legged': 'pelvis',
  'sit-legs-dangling': 'pelvis',
  'crouch-inside': 'pelvis',
  'lay-back': 'spine',
  'lay-front': 'chest',
  'lay-side': 'pelvis',
  kneel: 'shin_l',
  'stand-on': null,
  lean: 'chest',
};

/** Poses whose seat point is measured on the deformed mesh markers (seat, back, feet; ATT1), so the shape is in it. */
const MARKER_MEASURED: ReadonlySet<AttachmentPose> = new Set([
  'sit', 'sit-cross-legged', 'sit-legs-dangling', 'crouch-inside', 'lay-back', 'stand-on', 'lean',
]);

/** The capsule whose radius change compensates the upper seat point, or null when the measured point already does. */
export function compensatedSeatCapsule(pose: AttachmentPose): string | null {
  return MARKER_MEASURED.has(pose) ? null : SEAT_CAPSULE[pose];
}

/**
 * The pose a character takes on an anchor: `wanted` when the anchor allows it and a clip exists for it, else the
 * anchor's first pose with a clip. Null when none of the anchor's poses can be played.
 */
export function stackPoseFor(anchor: Pick<StackAnchor, 'poses'>, hasClip: (pose: AttachmentPose) => boolean, wanted?: AttachmentPose | null): AttachmentPose | null {
  const poses = stackPoses(anchor).filter(hasClip);
  if (wanted && poses.includes(wanted)) return wanted;
  return poses[0] ?? null;
}
