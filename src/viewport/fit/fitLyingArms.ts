// Lying arms of the Fit layer (SPEC §43.1, QR1; follow-up #44): by the sides, on the chest or behind the head (Auto by
// the support width, lying on the back only). Each arm by its own upper-block fade; Auto takes hands that rest low by
// or on the body (and the idle arm of a one-armed gesture), leaves a hand already by its side where the clip put it
// (settled onto the surface), and never reaches for the base under a lying rider. The IK is hinge-aware with the hand
// following the forearm (fitRig.ikChain); applyHands then lays the palm on what is under it. The head lift leaves
// the hands where the clip put them (holdHands). No React (node-safe).
import { Quaternion, Vector3 } from 'three';
import { lyingArmsFor, lyingHandTarget, lyingRestingWeight } from '../../interaction/fit/arms.ts';
import type { Vec3 } from '../../interaction/fit/support.ts';
import { applyTwoBone } from '../../interaction/ik/twoBone.ts';
import { armJoints, dist, type FitContext, holdingHand, SIDES } from './fitContext.ts';
import { ikChain, jointsAt, relaxHand, seatCapsules } from './fitRig.ts';

const world = (node: { getWorldPosition: (v: Vector3) => Vector3 }): Vec3 => {
  const p = node.getWorldPosition(new Vector3());
  return [p.x, p.y, p.z];
};

/**
 * Follow-up #44: the head lift (liftHead: the upper spine and the neck bend toward the pillow or the box's cushion)
 * swings the shoulders up, and with them every arm: a clip-owned arm's wrist dropped 2.1–2.4 cm into the floor (its
 * elbow sits right above the upper spine's pivot). Call before the lift; the returned function puts each wrist back
 * where the clip had it (two-bone IK, the elbow toward where it was, the hand's world rotation kept). The Fit's own
 * arms are fitted after it as before.
 */
export function holdHands(ctx: FitContext): () => void {
  const held = SIDES.flatMap((side) => {
    const upper = ctx.runtime.boneWorld(`upperarm_${side}`);
    const lower = ctx.runtime.boneWorld(`lowerarm_${side}`);
    const hand = ctx.runtime.boneWorld(`hand_${side}`);
    if (!upper || !lower || !hand) return [];
    return [{ upper, lower, hand, wrist: world(hand), elbow: world(lower), rotation: hand.getWorldQuaternion(new Quaternion()) }];
  });
  return () => {
    for (const h of held) {
      applyTwoBone(h.upper, h.lower, h.hand, h.wrist, 1, { pole: h.elbow, keepEnd: 'world' });
      const parent = h.lower.getWorldQuaternion(new Quaternion());
      h.hand.quaternion.copy(parent.invert().multiply(h.rotation)).normalize();
      h.hand.updateMatrixWorld(true);
    }
  };
}

const UP: Vec3 = [0, 1, 0];

const horizontal = (v: Vec3): Vec3 | null => {
  const l = Math.hypot(v[0], v[2]);
  return l > 1e-6 ? [v[0] / l, 0, v[2] / l] : null;
};

/** What the lying arms need of the support: its height (seat space y) and width across the body. */
export interface LyingArmSurface {
  surfaceY: number;
  width: number;
}

/** Arms of a lying body onto the arrangement for its support (`axis`: toward the head, horizontal, seat space). */
export function fitLyingArms(ctx: FitContext, surface: LyingArmSurface, axis: Vec3): string | null {
  const attachment = ctx.entity.attachment;
  if (!attachment) return null;
  const { runtime, space, s, weight } = ctx;
  const auto = ctx.settings.arms === 'auto';
  // Auto only lying on the back; face down and on the side keep the clip's arms unless chosen. A rider's surface is
  // the back of the body under it: Auto leaves its hands to the clip.
  if (auto && (attachment.pose !== 'lay-back' || attachment.target.type === 'character')) return null;
  const shoulders = jointsAt(runtime, space, ['upperarm_l', 'upperarm_r'] as const);
  const arrangement = lyingArmsFor(ctx.settings.arms, surface.width, shoulders ? dist(shoulders.upperarm_l, shoulders.upperarm_r) + 0.1 * s : 0.45 * s);
  if (!arrangement) return null;
  const holding = holdingHand(runtime, ctx.entity.pose);
  const now = jointsAt(runtime, space, ['pelvis', 'spine_03', 'neck_01', 'head', 'thigh_l', 'thigh_r'] as const);
  if (!now) return null;
  const leftDir = horizontal([now.thigh_l[0] - now.thigh_r[0], 0, now.thigh_l[2] - now.thigh_r[2]]) ?? [axis[2], 0, -axis[0]];
  // Follow-up #44: the proxy has no belly capsule; the top of a lying belly is about one abdomen ('spine') radius over
  // the pelvis → chest line (interaction/fit/bellySurface.ts), so hands on the chest rest on a heavy belly, not in it.
  const caps = seatCapsules(runtime, space);
  const belly = caps.get('belly');
  const abdomen = caps.get('spine');
  const bellyTop = belly ? Math.max(belly.a[1], belly.b[1]) + belly.r
    : abdomen ? now.pelvis[1] + (now.spine_03[1] - now.pelvis[1]) * 0.45 + abdomen.r : undefined;
  for (const side of SIDES) {
    if (holding === side) continue;
    const arm = armJoints(ctx, side);
    if (!arm) continue;
    const resting = Math.max(lyingRestingWeight(arm.wrist, now.pelvis, now.neck_01, s), ctx.armsIdle?.[side] ?? 0);
    const w = weight * ctx.armWeights[side] * (auto ? resting : 1);
    if (w <= 1e-3) continue;
    const target = lyingHandTarget(arrangement, {
      side, arm, pelvis: now.pelvis, chest: now.spine_03, head: now.head, axis, left: leftDir, up: UP,
      surfaceY: surface.surfaceY, scale: s, bellyTop, halfWidth: surface.width / 2,
    });
    ikChain(runtime, space, [`upperarm_${side}`, `lowerarm_${side}`, `hand_${side}`], target.wrist, target.pole, w);
    relaxHand(runtime, side, w * (ctx.armsIdle?.[side] ?? 0));
  }
  return arrangement;
}
