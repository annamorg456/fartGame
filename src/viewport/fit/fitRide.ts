// Riding a character (SPEC §43.1, QR1; S1 anchors): sitting on a belly, back or shoulders, the legs straddle the base
// or go to one side by its width under the seat (measured on the base's posed proxy capsules, its arms left out), never
// through the floor (or, follow-up #46, the bed or couch the stack lies on); on a lap they hang side by side with the
// shins in front of the base's knees. Resting hands go onto the base. A leg mode chosen in Placement (not Auto) uses the
// seated leg fit on that support instead, except 'kneeling' (follow-up #64), which kneels astride the base. No React.
import { rideHandTarget } from '../../interaction/fit/arms.ts';
import { kneelTarget, legDims, rideTarget, straddleChoice } from '../../interaction/fit/legs.ts';
import { bodySupport, kneelSupport, legsFront, measureSupport, type SeatCapsule, type Support, toSeat } from '../../interaction/fit/support.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';
import {
  applyLegTarget, armJoints, type FitContext, fitLegs, holdingHand, legJoints, restingWeight, SIDES,
} from './fitContext.ts';
import { dirToWorld, dot, toWorld } from '../../interaction/fit/supportRays.ts';
import { stackPiece } from '../../stacking/piece.ts';
import { ikChain, jointAt, seatCapsules } from './fitRig.ts';
import { ROOM_FLOOR_Y, targetCaster } from './fitSupport.ts';

/** Seat-space height of the surface under a seat-space point (the piece the stack rests on), else null. */
type GroundAt = (p: readonly number[]) => number | null;

function rideLegs(ctx: FitContext, capsules: readonly SeatCapsule[], floor: Support, groundAt: GroundAt | null): void {
  const { runtime, space, s } = ctx;
  const { halfWidth } = bodySupport(capsules, runtime.height);
  const shinR = seatCapsules(runtime, space).get('shin_l')?.r ?? 0.05 * s;
  const l = legJoints(ctx, 'l');
  const r = legJoints(ctx, 'r');
  if (!l || !r) return;
  const hipHalf = Math.abs(l.hip[0] - r.hip[0]) / 2;
  // A lap is not straddled: the rider's thighs lie on the base's, the shins hang in front of its knees.
  const lap = ctx.entity.attachment?.anchor === 'lap';
  const choice = lap ? 'together' : straddleChoice(halfWidth, hipHalf, legDims(l, s, shinR).thigh);
  const front = lap ? legsFront(capsules, hipHalf + shinR * 2, runtime.height) : -Infinity;
  for (const side of SIDES) {
    const leg = side === 'l' ? l : r;
    const lctx = { side, leg, dims: legDims(leg, s, shinR), support: floor, t: ctx.t };
    const target = rideTarget(choice, lctx, halfWidth, 'l', front);
    if (floor.floorY !== null) target.ankle[1] = Math.max(target.ankle[1], floor.floorY + lctx.dims.ankleHeight);
    // Follow-up #46: kneeling astride on a mattress, the ankle stays on it (not through it to the floor).
    const ground = groundAt?.(target.ankle) ?? null;
    if (ground !== null) target.ankle[1] = Math.max(target.ankle[1], ground + lctx.dims.ankleHeight);
    applyLegTarget(ctx, side, target, lctx.dims.ankleHeight);
  }
}

/**
 * Follow-up #64: kneeling astride (the 'kneeling' leg mode): each knee down on the surface under it (the piece the
 * stack rests on, else the floor) outside the base's half-width, the shin back along it.
 */
function rideKneel(ctx: FitContext, capsules: readonly SeatCapsule[], floor: Support, groundAt: GroundAt | null, tuck = false): void {
  const { runtime, space, s } = ctx;
  const shinR = seatCapsules(runtime, space).get('shin_l')?.r ?? 0.05 * s;
  const l = legJoints(ctx, 'l');
  const r = legJoints(ctx, 'r');
  if (!l || !r) return;
  // His body between the surface and her hips, around where her thighs go down (a kneeling seat is on the surface).
  const hipY = (l.hip[1] + r.hip[1]) / 2;
  const hipZ = (l.hip[2] + r.hip[2]) / 2;
  const halfWidth = Math.max(bodySupport(capsules, runtime.height).halfWidth, kneelSupport(capsules, hipY, hipZ, legDims(l, s, shinR).thigh * 0.6).halfWidth);
  for (const side of SIDES) {
    const leg = side === 'l' ? l : r;
    const dims = legDims(leg, s, shinR);
    const lctx = { side, leg, dims, support: floor, t: ctx.t };
    const sign = side === 'l' ? 1 : -1;
    const probe = [sign * (halfWidth + shinR * 1.3 + 0.03), 0, leg.hip[2]];
    const ground = groundAt?.(probe) ?? floor.floorY ?? leg.hip[1] - dims.thigh - dims.shin;
    applyLegTarget(ctx, side, kneelTarget(lctx, halfWidth, ground, tuck), dims.ankleHeight);
  }
}

function rideHands(ctx: FitContext, capsules: readonly SeatCapsule[]): void {
  if (ctx.settings.arms === 'off') return;
  const { runtime, space, s } = ctx;
  const holding = holdingHand(runtime, ctx.entity.pose);
  const chest = jointAt(runtime, space, 'spine_03');
  if (!chest) return;
  for (const side of SIDES) {
    // Each arm by its own upper-block fade (the arm a gesture leaves alone still rests on the base).
    if (holding === side || ctx.armWeights[side] <= 1e-3) continue;
    const arm = armJoints(ctx, side);
    const hip = jointAt(runtime, space, `thigh_${side}`);
    if (!arm || !hip) continue;
    const target = rideHandTarget(side, arm, hip, capsules, arm.reach, s);
    if (!target) continue;
    // Auto: a resting hand, or an arm the upper blocks leave idle (they move only the other arm).
    const auto = ctx.settings.arms === 'auto' ? Math.max(restingWeight(arm.wrist, chest, hip, s), ctx.armsIdle?.[side] ?? 0) : 1;
    ikChain(runtime, space, [`upperarm_${side}`, `lowerarm_${side}`, `hand_${side}`], target.wrist, target.pole, ctx.weight * ctx.armWeights[side] * auto);
  }
}

export function rideFit(ctx: FitContext): void {
  const attachment = ctx.entity.attachment;
  if (attachment?.target.type !== 'character') return;
  const base = characterRuntimes.get(attachment.target.id);
  if (!base) return;
  const { runtime, space } = ctx;
  const capsules: SeatCapsule[] = base.proxy.capsules().map((c) => ({ a: toSeat(space, c.a), b: toSeat(space, c.b), r: c.radius, id: c.id }));
  // The floor plane, and (follow-up #46) the piece the stack rests on: on a man lying on a bed or a couch the legs
  // kneel on the mattress or hang to the floor in front, never through the piece.
  const piece = stackPiece(ctx.scene, attachment);
  const cast = piece ? targetCaster(piece).cast : () => [];
  const floor = measureSupport({ cast, space, floorWorldY: ROOM_FLOOR_Y, height: runtime.height });
  const down = dirToWorld(space, [0, -1, 0]);
  const groundAt: GroundAt | null = piece ? (p) => {
    // The first upward-facing surface straight down from the seat's height over the point.
    const hit = cast(toWorld(space, [p[0] ?? 0, 0.1 * ctx.s, p[2] ?? 0]), down, 1.5).find((h) => dot(h.normal, space.up) > 0.5);
    return hit ? toSeat(space, hit.point)[1] : null;
  } : null;
  const crouch = ctx.settings.mode === 'crouching';
  if (crouch || ctx.settings.mode === 'kneeling' || attachment.pose === 'kneel') rideKneel(ctx, capsules, floor, groundAt, crouch);
  else if (ctx.settings.mode !== 'auto') fitLegs(ctx, floor);
  else rideLegs(ctx, capsules, floor, groundAt);
  rideHands(ctx, capsules);
}
