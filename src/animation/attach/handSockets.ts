// Hand attachment sockets (SPEC §7.4): a prop parents to a hand bone with a grip offset. The grip frame is measured
// on the bind pose (hand, middle, index and pinky joints), so it does not depend on the rig's bone rolls:
//   +Y = toward the middle finger, +Z = out of the palm, origin a little in front of the palm.
// Follow-up #45 (SPEC §49.3): the lipstick and the brush sit in a pinch; `gripBasis` gives the frame at any offset (the
// gas mask carried in a hand uses it too).
import { Matrix4, type Skeleton, Vector3 } from 'three';
import type { HandPropKind } from './props.ts';

export type Hand = 'l' | 'r';

/** Per prop: distance along the hand and off the palm (metres). */
export const GRIP_OFFSETS: Record<HandPropKind, { along: number; off: number }> = {
  phone: { along: 0.055, off: 0.012 },
  book: { along: 0.06, off: 0.012 },
  // Follow-up #45: between the thumb and the index's middle joint.
  lipstick: { along: 0.08, off: 0.02 },
  brush: { along: 0.075, off: 0.018 },
  // Follow-up #61: hanging props pinched at the fingertips (the hang group points down from here).
  pendulum: { along: 0.085, off: 0.015 },
  sock: { along: 0.085, off: 0.015 },
  tshirt: { along: 0.085, off: 0.015 },
  boxers: { along: 0.085, off: 0.015 },
};

/** The bind position of a named bone of a skeleton (null when missing). */
export function bindPosition(skeleton: Skeleton, name: string): Vector3 | null {
  const i = skeleton.bones.findIndex((b) => b.name === name);
  const inverse = i >= 0 ? skeleton.boneInverses[i] : undefined;
  return inverse ? new Vector3().setFromMatrixPosition(inverse.clone().invert()) : null;
}

/** The grip frame (pure geometry on the joint positions) with its origin `along` the hand and `off` the palm. */
export function gripBasis(hand: Vector3, middle: Vector3, index: Vector3, pinky: Vector3, side: Hand, along: number, off: number): Matrix4 {
  const dir = middle.clone().sub(hand).normalize();
  const across = pinky.clone().sub(index);
  const palm = across.clone().cross(dir).multiplyScalar(side === 'l' ? 1 : -1).normalize();
  const x = dir.clone().cross(palm).normalize();
  const z = x.clone().cross(dir).normalize();
  const origin = hand.clone().addScaledVector(dir, along).addScaledVector(z, off);
  return new Matrix4().makeBasis(x, dir, z).setPosition(origin);
}

/** Grip frame of a hand prop in bind space. */
export function gripFrame(hand: Vector3, middle: Vector3, index: Vector3, pinky: Vector3, side: Hand, prop: HandPropKind): Matrix4 {
  const { along, off } = GRIP_OFFSETS[prop];
  return gripBasis(hand, middle, index, pinky, side, along, off);
}

/** The bind joints a grip frame is measured on (hand, middle, index, pinky), or null when the rig lacks one. */
export function gripJoints(skeleton: Skeleton, side: Hand): [Vector3, Vector3, Vector3, Vector3] | null {
  const [hand, middle, index, pinky] = ['hand', 'middle_01', 'index_01', 'pinky_01'].map((n) => bindPosition(skeleton, `${n}_${side}`));
  return hand && middle && index && pinky ? [hand, middle, index, pinky] : null;
}

/** The prop's transform in the hand bone's local space, or null when the rig has no hand joints. */
export function socketMatrix(skeleton: Skeleton, side: Hand, prop: HandPropKind): Matrix4 | null {
  const joints = gripJoints(skeleton, side);
  const i = skeleton.bones.findIndex((b) => b.name === `hand_${side}`);
  const inverse = i >= 0 ? skeleton.boneInverses[i] : undefined;
  if (!joints || !inverse) return null;
  return inverse.clone().multiply(gripFrame(...joints, side, prop));
}
