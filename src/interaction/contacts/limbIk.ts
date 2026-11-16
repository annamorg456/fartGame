// Limbs by IK (SPEC §41, CLIP1 step 2) and the rotation helpers of the solver: the smallest move that clears several
// contact planes, the IK target projected onto the surface, two-bone IK (interaction/ik/twoBone.ts, pole kept: the
// knee or elbow keeps bending the way it bends now) turned into per-bone rotation offsets in the parent's space, and
// swings that bend a joint so a point moves away from a contact. Offsets are rotation vectors (axis × angle, radians),
// capped per joint (25°, §41). three.js math only, no scene access.
import { Quaternion, Vector3 } from 'three';
import { solveTwoBone } from '../ik/twoBone.ts';
import type { Vec3 } from './proxies.ts';

export type Quat = [number, number, number, number];

/** Largest correction per joint (SPEC §41). */
export const MAX_JOINT_ANGLE = (25 * Math.PI) / 180;
/** Extra clearance past the surface so the corrected part rests on it, not in it (m). */
export const SURFACE_MARGIN = 0.004;

export interface Constraint {
  /** Unit direction out of the obstacle. */
  normal: Vec3;
  depth: number;
}

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * The smallest move (approximately) that clears every constraint: start at zero and push along each violated normal
 * by what is still missing, a few rounds (exact for one plane or orthogonal planes).
 */
export function resolveDelta(constraints: readonly Constraint[], rounds = 6): Vec3 {
  const d: Vec3 = [0, 0, 0];
  for (let r = 0; r < rounds; r++) {
    let moved = false;
    for (const c of constraints) {
      const missing = c.depth - dot(d, c.normal);
      if (missing <= 1e-6) continue;
      d[0] += c.normal[0] * missing;
      d[1] += c.normal[1] * missing;
      d[2] += c.normal[2] * missing;
      moved = true;
    }
    if (!moved) break;
  }
  return d;
}

/** The IK target: the end joint moved by the contact's clearing move plus the resting margin along its direction. */
export function projectTarget(end: Vec3, delta: Vec3, margin = SURFACE_MARGIN): Vec3 {
  const l = Math.hypot(delta[0], delta[1], delta[2]);
  if (l < 1e-9) return [...end];
  const k = (l + margin) / l;
  return [end[0] + delta[0] * k, end[1] + delta[1] * k, end[2] + delta[2] * k];
}

const qa = new Quaternion();
const qb = new Quaternion();
const va = new Vector3();
const vb = new Vector3();

export const quat = (q: Quaternion): Quat => [q.x, q.y, q.z, q.w];
export const toQuaternion = (q: Quat, out = new Quaternion()): Quaternion => out.set(q[0], q[1], q[2], q[3]);

/** Rotation vector (axis × angle) of a quaternion, shortest way round. */
export function rotVecOf(q: Quaternion): Vec3 {
  const w = Math.min(1, Math.max(-1, q.w));
  const sign = w < 0 ? -1 : 1;
  const angle = 2 * Math.acos(Math.abs(w));
  const s = Math.sqrt(Math.max(0, 1 - w * w));
  if (s < 1e-8 || angle < 1e-8) return [0, 0, 0];
  const k = (sign * angle) / s;
  return [q.x * k, q.y * k, q.z * k];
}

/** Quaternion of a rotation vector. */
export function quatOfRotVec(v: Vec3, out = new Quaternion()): Quaternion {
  const angle = Math.hypot(v[0], v[1], v[2]);
  if (angle < 1e-9) return out.identity();
  return out.setFromAxisAngle(va.set(v[0] / angle, v[1] / angle, v[2] / angle), angle);
}

/** A rotation vector shortened to at most `max` radians. */
export function capRotVec(v: Vec3, max = MAX_JOINT_ANGLE): Vec3 {
  const angle = Math.hypot(v[0], v[1], v[2]);
  if (angle <= max || angle < 1e-12) return [...v];
  const k = max / angle;
  return [v[0] * k, v[1] * k, v[2] * k];
}

/** A world rotation D as an offset in the bone's parent space (applied as bone.quaternion.premultiply(offset)). */
export function localOffset(world: Quaternion, parentWorld: Quat): Vec3 {
  const p = toQuaternion(parentWorld, qa);
  const inv = qb.copy(p).invert();
  return rotVecOf(inv.multiply(world).multiply(p));
}

/** The world rotation about `pivot` that turns `from` toward `to` (both world points). */
export function swing(pivot: Vec3, from: Vec3, to: Vec3): Quaternion {
  va.set(from[0] - pivot[0], from[1] - pivot[1], from[2] - pivot[2]);
  vb.set(to[0] - pivot[0], to[1] - pivot[1], to[2] - pivot[2]);
  if (va.lengthSq() < 1e-12 || vb.lengthSq() < 1e-12) return new Quaternion();
  return new Quaternion().setFromUnitVectors(va.normalize(), vb.normalize());
}

export interface ChainPose {
  /** World positions of the upper joint (hip, shoulder), the middle one (knee, elbow) and the end (ankle, wrist). */
  upper: Vec3;
  middle: Vec3;
  end: Vec3;
  /** World rotations of the upper bone's parent and of the upper bone. */
  upperParent: Quat;
  upperWorld: Quat;
}

export interface ChainOffsets {
  upper: Vec3;
  lower: Vec3;
  /** True when a joint hit the per-joint cap (the end may stop short of the target). */
  capped: boolean;
}

/**
 * Two-bone IK onto `target` as rotation offsets: the upper bone turns so the middle joint lands on the solved knee or
 * elbow, the lower bone so the end lands on the target (clamped to reach). Each offset is capped per joint.
 */
export function chainOffsets(pose: ChainPose, target: Vec3, max = MAX_JOINT_ANGLE): ChainOffsets {
  const { knee, ankle } = solveTwoBone(pose.upper, pose.middle, pose.end, target);
  const d1 = swing(pose.upper, pose.middle, knee);
  const upper = capRotVec(localOffset(d1, pose.upperParent), max);
  // The lower bone's direction after the upper turn, then the turn onto the solved end.
  const appliedUpper = quatOfRotVec(upper, new Quaternion());
  const parent = toQuaternion(pose.upperParent, new Quaternion());
  const d1Applied = parent.clone().multiply(appliedUpper).multiply(parent.clone().invert());
  const middle = new Vector3(...pose.middle).sub(new Vector3(...pose.upper)).applyQuaternion(d1Applied).add(new Vector3(...pose.upper));
  const end = new Vector3(...pose.end).sub(new Vector3(...pose.upper)).applyQuaternion(d1Applied).add(new Vector3(...pose.upper));
  const m: Vec3 = [middle.x, middle.y, middle.z];
  const d2 = swing(m, [end.x, end.y, end.z], [ankle[0] + (m[0] - knee[0]), ankle[1] + (m[1] - knee[1]), ankle[2] + (m[2] - knee[2])]);
  // The lower bone's parent (the upper bone) after the upper offset.
  const upperAfter = d1Applied.clone().multiply(toQuaternion(pose.upperWorld, new Quaternion()));
  const lowerRaw = localOffset(d2, quat(upperAfter));
  const lower = capRotVec(lowerRaw, max);
  const capped = Math.hypot(...localOffset(d1, pose.upperParent)) > max + 1e-6 || Math.hypot(...lowerRaw) > max + 1e-6;
  return { upper, lower, capped };
}

/** A single joint's swing (rotation offset in its parent's space) that moves `point` by `delta`, capped. */
export function swingOffset(pivot: Vec3, point: Vec3, delta: Vec3, parentWorld: Quat, max = MAX_JOINT_ANGLE): { offset: Vec3; capped: boolean } {
  const q = swing(pivot, point, [point[0] + delta[0], point[1] + delta[1], point[2] + delta[2]]);
  const raw = localOffset(q, parentWorld);
  const angle = Math.hypot(raw[0], raw[1], raw[2]);
  return { offset: capRotVec(raw, max), capped: angle > max + 1e-6 };
}
