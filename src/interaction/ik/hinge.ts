// Limb hinges for the two-bone IK (follow-up #44): an elbow or knee flexes about one axis of its own bone. The built-in
// skeleton (ss-humanoid-v1) flexes the forearm and the shin about their local X, so the hinge of the middle joint, in
// the upper bone's frame, is the child's rest local X carried into the parent: the same axis the pose audit measures
// sideways bends against. It is signed from the rest bend (the A-pose elbow is bent about 46°, the knee about 6°) so
// that a positive rotation flexes. Pure three.js math.
import { type Quaternion, Vector3 } from 'three';

const X = new Vector3(1, 0, 0);

export interface HingeRest {
  /** Rest world (or bind space) rotations of the upper and lower bone. */
  upper: Quaternion;
  lower: Quaternion;
  /** Rest positions of the upper, middle and end joints (same space). */
  a: Vector3;
  b: Vector3;
  c: Vector3;
}

/**
 * The flexion hinge of the middle joint in the upper bone's local frame (unit; a positive rotation about it bends the
 * limb further), or null when the rest limb is too straight to tell the flexion side or does not bend about local X.
 */
export function restHinge(rest: HingeRest, minBendDeg = 2): Vector3 | null {
  const u = rest.b.clone().sub(rest.a);
  const f = rest.c.clone().sub(rest.b);
  if (u.lengthSq() < 1e-12 || f.lengthSq() < 1e-12) return null;
  const bend = new Vector3().crossVectors(u.normalize(), f.normalize());
  const sin = bend.length();
  if (sin < Math.sin((minBendDeg * Math.PI) / 180)) return null;
  const hinge = X.clone().applyQuaternion(rest.lower);
  const along = hinge.dot(bend.divideScalar(sin));
  // Local X must be (close to) the rest bend normal, or this rig flexes about another axis: no hinge then.
  if (Math.abs(along) < 0.7) return null;
  return hinge.multiplyScalar(Math.sign(along)).applyQuaternion(rest.upper.clone().invert()).normalize();
}
