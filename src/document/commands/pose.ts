// Pose commands (SPEC §7.4, B9): default clip, speed, start offset, look-at, torso twist, head tilt, hand prop.
// Slider drags run in a history transaction or coalesce by key (one undo step per drag).
import type { Command } from '../store.ts';
import type { HandPropChoice, Id, LookAtMode, PoseParams, Vec3 } from '../types.ts';

export interface PosePatch {
  clipId?: string;
  speed?: number;
  offset?: number;
  lookAt?: { mode?: LookAtMode; point?: Vec3 | null; targetId?: Id | null };
  torsoTwist?: number;
  headTilt?: number;
  handProp?: HandPropChoice;
}

const MODES: readonly LookAtMode[] = ['none', 'point', 'character', 'camera'];
const PROPS: readonly HandPropChoice[] = ['auto', 'none', 'phone', 'book', 'lipstick', 'brush', 'pendulum', 'sock', 'tshirt', 'boxers'];
const clamp = (v: number | undefined, lo: number, hi: number, fallback: number): number =>
  v === undefined || !Number.isFinite(v) ? fallback : Math.min(hi, Math.max(lo, v));
const finiteVec = (v: Vec3): boolean => v.length === 3 && v.every((c) => Number.isFinite(c));

/** Applies a pose patch with clamping; invalid values are ignored. Pure, so it is unit-tested directly. */
export function patchPose(pose: PoseParams, patch: PosePatch, selfId?: Id): void {
  if (patch.clipId && patch.clipId.startsWith('clip.')) pose.clipId = patch.clipId;
  pose.speed = clamp(patch.speed, 0.25, 2, pose.speed);
  pose.offset = clamp(patch.offset, -3600, 3600, pose.offset);
  pose.torsoTwist = clamp(patch.torsoTwist, -30, 30, pose.torsoTwist);
  pose.headTilt = clamp(patch.headTilt, -20, 20, pose.headTilt);
  if (patch.handProp && PROPS.includes(patch.handProp)) pose.handProp = patch.handProp;
  const look = patch.lookAt;
  if (look) {
    if (look.mode && MODES.includes(look.mode)) pose.lookAt.mode = look.mode;
    if (look.point === null || (look.point && finiteVec(look.point))) pose.lookAt.point = look.point ? [...look.point] : null;
    // A character never looks at itself.
    if (look.targetId !== undefined) pose.lookAt.targetId = look.targetId === selfId ? null : look.targetId;
  }
}

export const setPose: Command<{ ids: Id[]; pose: PosePatch; coalesce?: string; label?: string }> = {
  type: 'character/pose',
  label: ({ label }) => label ?? 'Change pose',
  coalesceKey: ({ coalesce }) => coalesce,
  apply: (doc, { ids, pose }) => {
    for (const id of ids) {
      const entity = doc.entities[id];
      if (entity?.kind === 'character') patchPose(entity.pose, pose, id);
    }
  },
};
