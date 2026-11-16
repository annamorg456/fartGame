// Runtime reach targets (follow-up #44, SPEC §48.8): one hand's contact goal on the live body from the contributions of
// the clips posing it (sources.ts), where the clips' arms put its palm, and how far the landmarks' frames turned from
// their authored turn against the chest (body landmarks, and face landmarks with that turn as a rotation vector, which
// the hand follows). Pure three.js math on a posed skeleton (landmarks.ts), no React.
import { Quaternion, Vector3 } from 'three';
import { carried, type HandSide, isFaceLandmark, landmark, type LandmarkBody, type PosedBones } from './landmarks.ts';
import type { Contribution } from './sources.ts';
import { type HandReachTrack, landmarkTurn, sampleAnchors, sampleArm } from './track.ts';

/** A rotation vector (axis × angle, radians) as a quaternion. */
function fromRotationVector(r: readonly number[]): Quaternion {
  const v = new Vector3(r[0] ?? 0, r[1] ?? 0, r[2] ?? 0);
  const angle = v.length();
  return angle < 1e-9 ? new Quaternion() : new Quaternion().setFromAxisAngle(v.divideScalar(angle), angle);
}

/** How a sample's landmark frames turned from their authored turn against the live chest. */
export interface Turned {
  /** Body landmarks' turn (rad). */
  turn: number;
  /** Face landmarks' turn (rad), and that turn as a world rotation vector (what the hand turns by to follow the face). */
  face: number;
  spin: Vector3;
}

/** One track sample on the live body: the palm's goal and how far its landmarks' frames turned from their authored turn. */
function sampleTarget(body: LandmarkBody, pose: PosedBones, track: HandReachTrack, sample: readonly number[]): ({ goal: Vector3 } & Turned) | null {
  const goal = new Vector3();
  const spin = new Vector3();
  let turn = 0;
  let face = 0;
  let total = 0;
  const chest = carried(body, pose, 'spine_03');
  for (const { to, offset, share } of sampleAnchors(track, sample)) {
    try {
      const { point, frame } = landmark(body, pose, to);
      goal.addScaledVector(point.add(new Vector3(...offset).multiplyScalar(body.scale ?? 1).applyQuaternion(frame)), share);
      // The frame now against where it would be had it kept its authored turn against the live chest.
      const kept = chest.clone().multiply(fromRotationVector(landmarkTurn(track, to)));
      if (isFaceLandmark(to)) {
        const q = frame.clone().multiply(kept.invert());
        if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
        const angle = 2 * Math.acos(Math.min(1, q.w));
        face += angle * share;
        if (angle > 1e-6) spin.addScaledVector(new Vector3(q.x, q.y, q.z).normalize(), angle * share);
      } else turn += frame.angleTo(kept) * share;
      total += share;
    } catch {
      // A landmark this runtime does not know (or a bone the rig lacks): that anchor is skipped.
    }
  }
  return total > 0 ? { goal: goal.divideScalar(total), turn: turn / total, face: face / total, spin: spin.divideScalar(total) } : null;
}

/** Where the clip's arm puts the palm in one sample: its shoulder offset carried by the live chest. */
function armPoint(body: LandmarkBody, pose: PosedBones, side: HandSide, sample: readonly number[]): Vector3 | null {
  const shoulder = pose.pos(`clavicle_${side}`);
  if (!shoulder) return null;
  return new Vector3(...sampleArm(sample)).multiplyScalar(body.scale ?? 1).applyQuaternion(carried(body, pose, 'spine_03')).add(shoulder);
}

/**
 * A hand's targets this frame: the contact goal on the live body, where the playing clips' arms put the palm, and how
 * far (rad) the landmarks' frames turned against the chest from their authored turn.
 */
export interface HandTargets extends Turned {
  goal: Vector3;
  arm: Vector3;
  /**
   * Each contribution's own goal and arm point by its weight: across a crossfade two clips' contacts overlap, and each
   * is judged settled or on its way by its own arm point (averaged, a hip contact and a crossed-arm one met in the chest).
   */
  parts: Array<{ goal: Vector3; arm: Vector3; weight: number }>;
}

const lerpN = (a: number, b: number, u: number): number => a + (b - a) * u;

/** The contributions' targets averaged by weight (null: no landmark found). */
export function handTargets(body: LandmarkBody, pose: PosedBones, side: HandSide, contributions: readonly Contribution[]): HandTargets | null {
  const goal = new Vector3();
  const arm = new Vector3();
  const spin = new Vector3();
  const parts: HandTargets['parts'] = [];
  let turn = 0;
  let face = 0;
  let total = 0;
  for (const c of contributions) {
    const ta = sampleTarget(body, pose, c.track, c.at.a);
    const tb = c.at.b === c.at.a ? ta : sampleTarget(body, pose, c.track, c.at.b);
    const ra = armPoint(body, pose, side, c.at.a);
    const rb = armPoint(body, pose, side, c.at.b);
    const u = c.at.u;
    const t = ta && tb ? {
      goal: ta.goal.clone().lerp(tb.goal, u), turn: lerpN(ta.turn, tb.turn, u), face: lerpN(ta.face, tb.face, u), spin: ta.spin.clone().lerp(tb.spin, u),
    } : (ta ?? tb);
    const r = ra && rb ? ra.lerp(rb, u) : (ra ?? rb);
    if (!t || !r || c.weight <= 0) continue;
    parts.push({ goal: t.goal.clone(), arm: r.clone(), weight: c.weight });
    goal.addScaledVector(t.goal, c.weight);
    arm.addScaledVector(r, c.weight);
    spin.addScaledVector(t.spin, c.weight);
    turn += t.turn * c.weight;
    face += t.face * c.weight;
    total += c.weight;
  }
  return total > 0 ? {
    goal: goal.divideScalar(total), arm: arm.divideScalar(total), turn: turn / total, face: face / total, spin: spin.divideScalar(total), parts,
  } : null;
}
