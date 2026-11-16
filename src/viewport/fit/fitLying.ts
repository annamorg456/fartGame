// Lying fit in the live scene (SPEC §43.1, QR1): the body measured along its own axis (pelvis → neck) against the
// surface it lies on (lyingFor: room to each end and what rises there), then slid so the shoulders stay on it, the
// head lifted onto the armrest or pillow (upper spine and neck bend toward it), the legs bent or hung over the far
// armrest, and the arms by the sides, on the chest or behind the head (fitLyingArms.ts). Follow-up #44: the floor and
// a body underneath are open (nothing to measure), the head rises only by what its support stands above it, a boxed
// head rests on the box's cushion, bent knees point the way the body faces, and under a lid the limbs stay inside the
// box's walls; on an anchor tilted to prop the head (a bed's lie anchors) the legs turn back by the tilt and lie level
// (levelLegs, run by applyFit). No React.
import { anchorPlacement } from '../../interaction/anchors.ts';
import { SINK } from '../../interaction/contactSolver.ts';
import { restingLow } from '../../interaction/attachment/seatPoints.ts';
import { lyingFit } from '../../interaction/fit/lying.ts';
import { dirToWorld, dot, toSeat, toWorld, type Vec3 } from '../../interaction/fit/support.ts';
import { dist, type FitContext, legJoints, SIDES } from './fitContext.ts';
import { fitLyingArms, holdHands } from './fitLyingArms.ts';
import { keepLimbsInside } from './fitInside.ts';
import { bendAboutLeft, ikChain, jointAt, jointsAt, seatCapsules, shiftPelvis, swingToward } from './fitRig.ts';
import { lyingFor, targetCaster } from './fitSupport.ts';
import type { LyingSupport, SeatSpace } from '../../interaction/fit/support.ts';
import type { CharacterRuntime } from '../../character/CharacterBuilder.ts';
import type { SceneDoc } from '../../document/types.ts';
import type { Attachment } from '../../interaction/attachment/model.ts';
import { softHeadSink, softSinkFor } from '../soft/softSink.ts';
import { anchorOf } from '../anchors/anchorWorld.ts';

/**
 * Follow-up #41: lying on the floor with only the head inside a head box. Its rays would read the box as a wall at the
 * head end and slide the head out of it; the anchor already puts the neck in the notch, so the body stays as posed on
 * open floor (no slide, no head lift from the ends, arms by the sides). Follow-up #44: the same on the room floor and
 * on another character (no meshes to measure: the floor is endless, a body has no length to slide along).
 */
const OPEN_FLOOR: LyingSupport = { surfaceY: 0, head: { room: 9, rise: null }, feet: { room: 9, rise: null }, width: 9 };
/** Lying face down, bent shins rise this high toward the buttocks (× scale). */
const PRONE_HEEL = 0.3;

/**
 * The open floor under a lying body, in seat space: where the placement rests it (contactSolver: SINK above the part
 * restingLow names: the seat and back markers on the back, the lowest trunk point face down or on the side), less the
 * Placement offset. The seat point is not on the surface itself.
 */
function openFloor(ctx: FitContext): LyingSupport {
  const attachment = ctx.entity.attachment;
  if (!attachment) return OPEN_FLOOR;
  const low = restingLow(attachment.pose, ctx.runtime.seatInputs(attachment.pose));
  if (low === null) return OPEN_FLOOR;
  return { ...OPEN_FLOOR, surfaceY: low - ctx.runtime.seatPoint(attachment.pose)[1] + SINK - (attachment.offset[1] ?? 0) };
}

const horizontal = (v: Vec3): Vec3 | null => {
  const l = Math.hypot(v[0], v[2]);
  return l > 1e-6 ? [v[0] / l, 0, v[2] / l] : null;
};
const dotH = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[2] * b[2];
const unit = (v: Vec3): Vec3 | null => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-6 ? [v[0] / l, v[1] / l, v[2] / l] : null;
};

/** Lifts the head by `lift` (m along up) with the upper spine (60%) and the neck (40%). */
function liftHead(ctx: FitContext, lift: number): void {
  const parts: Array<[string, number]> = [['spine_03', 0.6], ['neck_01', 1]];
  let done = 0;
  for (const [bone, share] of parts) {
    const node = ctx.runtime.boneWorld(bone);
    const pivot = jointAt(ctx.runtime, ctx.space, bone);
    const head = jointAt(ctx.runtime, ctx.space, 'head');
    if (!node || !pivot || !head) return;
    const step = lift * share - done;
    const from: Vec3 = [head[0] - pivot[0], head[1] - pivot[1], head[2] - pivot[2]];
    const to: Vec3 = [from[0], from[1] + step, from[2]];
    swingToward(node, dirToWorld(ctx.space, from), dirToWorld(ctx.space, to));
    done += step;
  }
}

/**
 * QR8 (§43.8): the rays see the rest mattress; the body sank into it, and the head sinks into a soft pillow. The
 * surface is lowered by the body's sink, and the head rise is measured from there, minus the pillow's give.
 */
function sunkLying(lying: LyingSupport, ctx: FitContext): LyingSupport {
  const attachment = ctx.entity.attachment;
  if (!attachment) return lying;
  const sink = softSinkFor(ctx.scene, ctx.entity, anchorOf(ctx.scene, attachment));
  const headSink = softHeadSink(ctx.scene, attachment.target.type === 'object' ? attachment.target.id : undefined);
  if (sink <= 0 && headSink <= 0) return lying;
  const rise = lying.head.rise === null ? null : Math.max(0, lying.head.rise + sink - headSink);
  return { ...lying, surfaceY: lying.surfaceY - sink, head: { ...lying.head, rise } };
}

/**
 * Follow-up #44: the tilt (degrees) of the anchor a lying body is attached to, for its family (a bed's lie_left /
 * lie_right: families.lay-back.tiltDeg 6, raising the head end); 0 when none.
 */
export function lyingTilt(scene: SceneDoc, attachment: Attachment): number {
  const anchor = anchorOf(scene, attachment);
  return anchor ? anchorPlacement(anchor, attachment.pose).tiltDeg : 0;
}

/**
 * Follow-up #44: an anchor tilted to prop the head tilts the legs down with the torso (the heels sank about 6 cm under
 * the trunk's contact on a bed). Each thigh turns back about the seat's left axis (the tilt's own axis) by the tilt × w
 * around its hip, so the legs lie level as on the floor while the torso stays propped: on the back that is a hip flexion,
 * and it holds on the side or mid-roll too.
 */
export function levelLegs(runtime: CharacterRuntime, space: SeatSpace, tiltDeg: number, w: number): void {
  const angle = ((tiltDeg * Math.PI) / 180) * Math.min(1, Math.max(0, w));
  if (Math.abs(angle) < 1e-4) return;
  for (const side of SIDES) bendAboutLeft(runtime, space, `thigh_${side}`, -angle);
}

/** Follow-up #44: how far a boxed head must rise to rest on what is under it inside the box (its cushion), seat m. */
function boxedHeadLift(ctx: FitContext, head: { a: Vec3; b: Vec3; r: number }): number {
  const attachment = ctx.entity.attachment;
  if (!attachment) return 0;
  const centre: Vec3 = [(head.a[0] + head.b[0]) / 2, (head.a[1] + head.b[1]) / 2, (head.a[2] + head.b[2]) / 2];
  const bottom = Math.min(head.a[1], head.b[1]) - head.r;
  const down = dirToWorld(ctx.space, [0, -1, 0]);
  const up = dirToWorld(ctx.space, [0, 1, 0]);
  // From inside the head (inside the cavity) straight down: the first upward face is the cushion or the inner floor.
  for (const hit of targetCaster(attachment).cast(toWorld(ctx.space, centre), down, 0.6 * ctx.s)) {
    if (Math.abs(dot(hit.normal, up)) < 0.5) continue;
    return Math.max(0, Math.min(0.15 * ctx.s, toSeat(ctx.space, hit.point)[1] - bottom));
  }
  return 0;
}

export function lieFit(ctx: FitContext): void {
  const attachment = ctx.entity.attachment;
  if (!attachment) return;
  const { runtime, space, s, weight } = ctx;
  const j = jointsAt(runtime, space, ['pelvis', 'spine_03', 'neck_01', 'head', 'thigh_l', 'thigh_r', 'foot_l', 'foot_r'] as const);
  if (!j) return;
  const axis = horizontal([j.neck_01[0] - j.pelvis[0], 0, j.neck_01[2] - j.pelvis[2]]);
  if (!axis) return;
  const headInside = Boolean(anchorOf(ctx.scene, attachment)?.headInside);
  const lying = headInside || attachment.target.type !== 'object'
    ? openFloor(ctx)
    : sunkLying(lyingFor(ctx.id, attachment, space, runtime.height, j.pelvis, axis), ctx);
  const caps = seatCapsules(runtime, space);
  const headCap = caps.get('head');
  const headR = headCap?.r ?? 0.09 * s;
  const neckToHead: Vec3 = [j.head[0] - j.neck_01[0], j.head[1] - j.neck_01[1], j.head[2] - j.neck_01[2]];
  const nl = Math.hypot(...neckToHead) || 1;
  const crownP: Vec3 = [
    j.head[0] + (neckToHead[0] / nl) * (0.6 * nl + headR), j.head[1], j.head[2] + (neckToHead[2] / nl) * (0.6 * nl + headR),
  ];
  const rel = (p: Vec3): Vec3 => [p[0] - j.pelvis[0], p[1] - j.pelvis[1], p[2] - j.pelvis[2]];
  const left = legJoints(ctx, 'l');
  const fit = lyingFit({
    crown: dotH(rel(crownP), axis),
    shoulder: dotH(rel(j.spine_03), axis) + 0.05 * s,
    heel: Math.max(-dotH(rel(j.foot_l), axis), -dotH(rel(j.foot_r), axis)) + 0.05 * s,
    thigh: left ? dist(left.knee, left.hip) : 0.42 * s,
    shin: left ? dist(left.ankle, left.knee) : 0.42 * s,
    scale: s,
    ...(headCap ? { headClear: Math.min(headCap.a[1], headCap.b[1]) - headCap.r - lying.surfaceY } : {}),
  }, lying);

  // 1. Slide along the body.
  const shift = fit.shift * weight;
  shiftPelvis(runtime, space, [axis[0] * shift, 0, axis[2] * shift]);
  // 2. Head onto its support (or tucked away from a wall); a boxed head onto the cushion inside the box.
  const headLift = headInside && headCap ? boxedHeadLift(ctx, headCap) : fit.headLift;
  if (Math.abs(headLift) > 1e-3) {
    // The chest's share of the lift must not carry the arms with it (follow-up #44).
    const restore = holdHands(ctx);
    liftHead(ctx, Math.abs(headLift) * weight);
    restore();
  }
  // 3. Legs: knees bend (pointing the way the body faces), or calves over the armrest with the feet hanging past it.
  if (fit.ankle) {
    const pelvis = jointAt(runtime, space, 'pelvis') ?? j.pelvis;
    const perp: Vec3 = [-axis[2], 0, axis[0]];
    // Body forward = its left × toward the head: the side the knees point to.
    const l = unit([j.thigh_l[0] - j.thigh_r[0], j.thigh_l[1] - j.thigh_r[1], j.thigh_l[2] - j.thigh_r[2]]);
    const forward: Vec3 = (l && unit([l[1] * axis[2] - l[2] * axis[1], l[2] * axis[0] - l[0] * axis[2], l[0] * axis[1] - l[1] * axis[0]])) ?? [0, 1, 0];
    const up = attachment.pose === 'lay-front' && fit.legs === 'bend' ? Math.max(fit.ankle.up, PRONE_HEEL * s) : fit.ankle.up;
    for (const side of SIDES) {
      const leg = legJoints(ctx, side);
      if (!leg) continue;
      const lat = dotH([leg.ankle[0] - pelvis[0], 0, leg.ankle[2] - pelvis[2]], perp);
      const target: Vec3 = [
        pelvis[0] + axis[0] * fit.ankle.along + perp[0] * lat, lying.surfaceY + (lying.slope ?? 0) * fit.ankle.along + up,
        pelvis[2] + axis[2] * fit.ankle.along + perp[2] * lat,
      ];
      const pole: Vec3 = [leg.knee[0] + forward[0] * 0.3 * s, leg.knee[1] + forward[1] * 0.3 * s, leg.knee[2] + forward[2] * 0.3 * s];
      ikChain(runtime, space, [`thigh_${side}`, `calf_${side}`, `foot_${side}`], target, pole, weight, 'local');
    }
  }
  // 4. Arms; under a lid (a closed prank box) the arms and legs stay inside its walls.
  fitLyingArms(ctx, lying, axis);
  if (lying.walls) keepLimbsInside(ctx, lying.walls);
}
