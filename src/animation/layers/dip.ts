// Follow-up #44: when two upper gestures crossfade, each arm bone slerps straight from one pose to the other; with a
// large change at the shoulder that path takes the hand or forearm through the body. This decides whether a pair
// should dip through the base instead (timeline/crossfade.ts dipCrossfades): an arm both clips move turns more than
// DIP_ANGLE at the shoulder (the upper arm's local rotation) between the two clips at the crossfade.
import { type AnimationClip, Quaternion } from 'three';
import { blockClipTime } from '../timeline/crossfade.ts';
import type { ClipBlock } from '../timeline/model.ts';
import { sampleQuat } from './mixerUtil.ts';
import type { ArmSide } from './reference.ts';

export const DIP_ANGLE = 60;
const DEG = Math.PI / 180;

/** One side of a crossfade: the clip, its time there and the arms it moves. */
export interface DipSide {
  clip: AnimationClip;
  time: number;
  arms: Readonly<Record<ArmSide, boolean>>;
}

const QA = new Quaternion();
const QB = new Quaternion();

export function armsDiffer(a: DipSide, b: DipSide): boolean {
  for (const side of ['l', 'r'] as const) {
    if (!a.arms[side] || !b.arms[side]) continue;
    const bone = `upperarm_${side}`;
    if (sampleQuat(a.clip, bone, a.time, QA) && sampleQuat(b.clip, bone, b.time, QB) && QA.angleTo(QB) > DIP_ANGLE * DEG) return true;
  }
  return false;
}

/** The dipCrossfades test over loaded clips (`clipOf`: the clip and the arms it moves; null = not loaded: no dip). */
export function dipTest(clipOf: (clipId: string) => Omit<DipSide, 'time'> | null): (a: ClipBlock, b: ClipBlock, t: number) => boolean {
  return (a, b, t) => {
    const ca = a.clipId === b.clipId ? null : clipOf(a.clipId);
    const cb = ca ? clipOf(b.clipId) : null;
    if (!ca || !cb) return false;
    return armsDiffer({ ...ca, time: blockClipTime(a, t, ca.clip.duration) }, { ...cb, time: blockClipTime(b, t, cb.clip.duration) });
  };
}
