// Hands on another body (follow-up #45, SPEC §49.3): where a keyed hand rest with a `part` puts the hand. A part is a
// landmark of the other character (reach/landmarks.ts: the same skin points the clips reach with, on its live posed
// body and its own proxy radii), with the skin's outward normal there: the landmark's radial direction in its bone's
// carried frame (a face point points out of the face, the crown up, a shoulder up, the chest and belly forward). The
// wrists (`hand_l` / `hand_r`) are the wrist's skin on the side facing the reaching shoulder, so a hand grabs them from
// where it is. The hand's contact (its palm, or a held lipstick's or brush's tip) goes a small standoff out along the
// normal, so it touches without sinking in. Pure three.js math.
import { Vector3 } from 'three';
import { carried, LANDMARKS, landmark, type LandmarkBody, type PosedBones } from '../reach/landmarks.ts';
import type { HandRestPart } from './targets.ts';

/** Standoff of the contact from the skin along the normal (m at the authored height): a palm, a prop's tip. */
export const PART_STANDOFF = { palm: 0.02, tip: 0.015 } as const;
/** The standoff always stays within this range (m, × the body's height scale). */
export const STANDOFF_RANGE = [0.015, 0.03] as const;
/** The wrist's centre: this far from the wrist joint toward the elbow; its skin at this share of the forearm radius. */
const WRIST_AT = 0.1;
const WRIST_RADIUS = 0.75;

export interface PartGoal {
  /** The skin point (world). */
  point: Vector3;
  /** Out of the skin there (world, unit). */
  normal: Vector3;
}

/** The landmark a part names (`head` is the crown; the wrists are not landmarks). */
export const partLandmark = (part: HandRestPart): string => (part === 'head' ? 'crown' : part);

/** The wrist's skin facing `from` (the reaching shoulder), or null without the arm's joints. */
function wristGoal(body: LandmarkBody, pose: PosedBones, side: 'l' | 'r', from: Vector3): PartGoal | null {
  const hand = pose.pos(`hand_${side}`);
  const elbow = pose.pos(`lowerarm_${side}`);
  if (!hand || !elbow) return null;
  const axis = hand.clone().sub(elbow);
  if (axis.lengthSq() < 1e-10) return null;
  axis.normalize();
  const center = hand.clone().lerp(elbow, WRIST_AT);
  const normal = from.clone().sub(center);
  normal.addScaledVector(axis, -normal.dot(axis));
  // Straight along the forearm from the shoulder: the back of the wrist.
  if (normal.lengthSq() < 1e-8) normal.copy(body.palm[side]).applyQuaternion(carried(body, pose, `hand_${side}`)).negate();
  normal.normalize();
  const radius = (body.radii[`forearm_${side}`] ?? 0.035) * WRIST_RADIUS;
  return { point: center.addScaledVector(normal, radius), normal };
}

/**
 * The skin point and normal of a part on a posed body (null when the body lacks the joints). `from` is the reaching
 * hand's shoulder (world): the wrists are grabbed from its side.
 */
export function partGoal(body: LandmarkBody, pose: PosedBones, part: HandRestPart, from: Vector3): PartGoal | null {
  if (part === 'hand_l' || part === 'hand_r') return wristGoal(body, pose, part === 'hand_l' ? 'l' : 'r', from);
  const name = partLandmark(part);
  const def = LANDMARKS[name];
  if (!def) return null;
  let at: ReturnType<typeof landmark>;
  try {
    at = landmark(body, pose, name);
  } catch {
    return null;
  }
  const radial = def.r ? new Vector3(...def.r[1]) : new Vector3(0, 0, 1);
  if (radial.lengthSq() < 1e-10) radial.set(0, 0, 1);
  return { point: at.point, normal: radial.normalize().applyQuaternion(at.frame).normalize() };
}

/** Where the hand's contact goes: the skin point out along the normal by the standoff (clamped, × the height scale). */
export function standoffPoint(goal: PartGoal, standoff: number, scale = 1): Vector3 {
  const d = Math.min(STANDOFF_RANGE[1], Math.max(STANDOFF_RANGE[0], standoff)) * scale;
  return goal.point.clone().addScaledVector(goal.normal, d);
}
