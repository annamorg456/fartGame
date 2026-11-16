// Finger rig (SPEC §43.2, QR2): turns hand shapes (fingers.ts) into finger bone rotations. The flex axis of every
// finger joint is measured once on the skeleton from the grip overlay clip (its rotation from the rest pose is a pure
// curl), the spread axis of each first joint from the knuckle line (away from the middle finger). Per hand: blend
// toward a shape by weight, then the relax floor (no joint straighter than MIN_CURL unless the hand points).
// Follow-up #44: every flex axis is then signed so a positive curl turns the finger toward the palm (palm normal from the
// knuckle layout, palmSide): the overlay bends some knuckles (both index_01, the left middle_01) slightly backward, which
// turned every shape on those joints into a hyperextension. No React; three.js only.
import { type Bone, Quaternion, Vector3 } from 'three';
import { FINGER_NAMES, type FingerName, fingerBone, type HandShape, isPointing, relaxDeficit } from './fingers.ts';

type Side = 'l' | 'r';
type Joint = 0 | 1 | 2;
const JOINTS: readonly Joint[] = [0, 1, 2];
const DEG = Math.PI / 180;

interface JointAxes {
  bone: Bone;
  rest: Quaternion;
  flex: Vector3;
  spread: Vector3 | null;
}

/** A hand's input this frame: a shape to blend toward (weight 0–1) and whether the relax floor applies. */
export interface HandDrive {
  shape: HandShape | null;
  weight: number;
  relax: boolean;
}

const qa = new Quaternion();
const qb = new Quaternion();
const qc = new Quaternion();
const va = new Vector3();

/** The axis of a rotation (unit, sign so the angle is positive), or null below `minAngle` radians. */
function axisOf(q: Quaternion, minAngle: number): Vector3 | null {
  const w = Math.min(1, Math.abs(q.w));
  const angle = 2 * Math.acos(w);
  if (angle < minAngle) return null;
  const s = Math.sqrt(Math.max(1e-12, 1 - w * w));
  const sign = q.w < 0 ? -1 : 1;
  return new Vector3((q.x / s) * sign, (q.y / s) * sign, (q.z / s) * sign).normalize();
}

/**
 * The palm's outward normal of a hand in the hand bone's frame, from its knuckle layout (the wrist is the frame's
 * origin): for a left hand (middle knuckle) × (index − pinky knuckle), for a right hand the reverse (the convention of
 * viewport/hands/palmFrame.ts). Null when a knuckle is missing or the layout is degenerate.
 */
export function palmSide(side: Side, middle: Vector3, index: Vector3, pinky: Vector3): Vector3 | null {
  const along = middle.clone().normalize();
  const across = index.clone().sub(pinky).normalize();
  const n = side === 'l' ? along.cross(across) : across.cross(along);
  return n.lengthSq() > 1e-10 ? n.normalize() : null;
}

/** Signed angle (radians) of a local rotation's twist about `axis` relative to the rest rotation. */
function twistAbout(rest: Quaternion, q: Quaternion, axis: Vector3): number {
  const d = qa.copy(rest).invert().multiply(q);
  return 2 * Math.atan2(d.x * axis.x + d.y * axis.y + d.z * axis.z, d.w);
}

/**
 * Negates `flex` (a joint's axis in its own frame) when curling about it would turn the finger away from `palm` (the hand
 * frame's palm normal). `chain` maps the joint's frame into the hand's, `parentChain` its parent's; the finger runs along
 * the joint's child bone, or along the joint's own bone at the fingertip.
 */
function orientFlex(flex: Vector3, bone: Bone, chain: Quaternion, parentChain: Quaternion, palm: Vector3): void {
  const child = bone.children.find((c) => (c as Bone).isBone === true);
  const dir = child && child.position.lengthSq() > 1e-12
    ? child.position.clone().normalize().applyQuaternion(chain)
    : bone.position.clone().normalize().applyQuaternion(parentChain);
  const motion = flex.clone().applyQuaternion(chain).cross(dir);
  if (motion.dot(palm) < 0) flex.negate();
}

export class FingerRig {
  private axes: Map<string, JointAxes> | null = null;
  /** Per hand, in the hand bone's frame: the palm's outward normal and the knuckle direction. */
  private palms: Partial<Record<Side, { palm: Vector3; forward: Vector3 }>> = {};

  constructor(private readonly bones: ReadonlyMap<string, Bone>, private readonly rest: ReadonlyMap<string, Quaternion>) {}

  get ready(): boolean {
    return this.axes !== null;
  }

  /** Measures the axes on the grip overlay's rotations (once; false while something is missing). */
  measure(grip: ReadonlyMap<string, Quaternion> | null): boolean {
    if (this.axes) return true;
    if (!grip || grip.size === 0) return false;
    const axes = new Map<string, JointAxes>();
    for (const side of ['l', 'r'] as const) {
      const middle = this.bones.get(fingerBone('middle', 0, side));
      const index = this.bones.get(fingerBone('index', 0, side));
      const pinky = this.bones.get(fingerBone('pinky', 0, side));
      const palm = middle && index && pinky ? palmSide(side, middle.position, index.position, pinky.position) : null;
      for (const finger of FINGER_NAMES) {
        let fallback: Vector3 | null = null;
        const found: Array<{ name: string; bone: Bone; rest: Quaternion; flex: Vector3 | null }> = [];
        for (const joint of JOINTS) {
          const name = fingerBone(finger, joint, side);
          const bone = this.bones.get(name);
          const rest = this.rest.get(name);
          const g = grip.get(name);
          if (!bone || !rest) continue;
          const flex = g ? axisOf(qb.copy(rest).invert().multiply(g), 3 * DEG) : null;
          if (flex) fallback ??= flex;
          found.push({ name, bone, rest, flex });
        }
        if (!fallback) continue;
        // The chain's rest rotations into the hand's frame (joint i: rest_01 · … · rest_i).
        const chain = new Quaternion();
        for (const [i, j] of found.entries()) {
          const parentChain = chain.clone();
          chain.multiply(j.rest);
          const flex = (j.flex ?? found.slice(0, i).reverse().find((x) => x.flex)?.flex ?? fallback).clone();
          if (palm && !(finger === 'thumb' && i === 0)) orientFlex(flex, j.bone, chain, parentChain, palm);
          let spread: Vector3 | null = null;
          if (i === 0 && middle && finger !== 'middle') {
            // Knuckle line in the hand's frame, then into the first joint's rest frame; the bone runs along its child.
            const lateral = va.copy(j.bone.position).sub(middle.position).applyQuaternion(qc.copy(j.rest).invert());
            const child = this.bones.get(fingerBone(finger, 1, side));
            const dir = child ? child.position.clone().normalize() : new Vector3(0, 1, 0);
            const axis = new Vector3().crossVectors(dir, lateral);
            if (axis.lengthSq() > 1e-10) spread = axis.normalize();
          }
          axes.set(j.name, { bone: j.bone, rest: j.rest, flex, spread });
        }
      }
    }
    if (axes.size === 0) return false;
    this.axes = axes;
    for (const side of ['l', 'r'] as const) {
      // Curling turns the finger toward the palm: palm = flex axis × finger direction (middle finger), in the hand frame.
      const knuckle = axes.get(fingerBone('middle', 0, side));
      const child = this.bones.get(fingerBone('middle', 1, side));
      if (!knuckle || !child) continue;
      const dir = child.position.clone().normalize();
      const palm = new Vector3().crossVectors(knuckle.flex, dir).applyQuaternion(knuckle.rest).normalize();
      const forward = knuckle.bone.position.clone().normalize();
      if (palm.lengthSq() > 0.5 && forward.lengthSq() > 0.5) this.palms[side] = { palm, forward };
    }
    return true;
  }

  /** The palm normal and knuckle direction of a hand in its bone's frame (null until measured). */
  palm(side: Side): { palm: Vector3; forward: Vector3 } | null {
    return this.palms[side] ?? null;
  }

  /** Current flexion (degrees) of every joint of a hand. */
  curls(side: Side): Record<FingerName, number[]> {
    const out = {} as Record<FingerName, number[]>;
    for (const finger of FINGER_NAMES) {
      out[finger] = JOINTS.map((joint) => {
        const a = this.axes?.get(fingerBone(finger, joint, side));
        return a ? twistAbout(a.rest, a.bone.quaternion, a.flex) / DEG : 0;
      });
    }
    return out;
  }

  /** Blends a hand toward a shape and applies the relax floor. */
  apply(side: Side, drive: HandDrive): void {
    const axes = this.axes;
    if (!axes) return;
    const w = Math.min(1, Math.max(0, drive.weight));
    if (drive.shape && w > 1e-3) {
      for (const finger of FINGER_NAMES) {
        const shape = drive.shape[finger];
        for (const joint of JOINTS) {
          const a = axes.get(fingerBone(finger, joint, side));
          if (!a) continue;
          const target = qb.copy(a.rest).multiply(qc.setFromAxisAngle(a.flex, shape.curl[joint] * DEG));
          if (joint === 0 && a.spread && shape.spread !== 0) target.multiply(qc.setFromAxisAngle(a.spread, shape.spread * DEG));
          a.bone.quaternion.slerp(target, w);
        }
      }
    }
    if (!drive.relax) return;
    const curls = this.curls(side);
    const pointing = isPointing(curls);
    for (const finger of FINGER_NAMES) {
      for (const joint of JOINTS) {
        const a = axes.get(fingerBone(finger, joint, side));
        if (!a) continue;
        const deficit = relaxDeficit(finger, joint, curls[finger][joint] ?? 0, pointing);
        if (deficit > 0.05) a.bone.quaternion.multiply(qc.setFromAxisAngle(a.flex, deficit * DEG));
      }
    }
  }

  /** QR4: extra flexion (degrees per finger: thumb … pinky) spread over the three joints (40 / 35 / 25 %). */
  addCurl(side: Side, curls: readonly number[]): void {
    const axes = this.axes;
    if (!axes) return;
    FINGER_NAMES.forEach((finger, f) => {
      const deg = curls[f] ?? 0;
      if (Math.abs(deg) < 0.05) return;
      JOINTS.forEach((joint) => {
        const a = axes.get(fingerBone(finger, joint, side));
        if (a) a.bone.quaternion.multiply(qc.setFromAxisAngle(a.flex, deg * CURL_SHARE[joint] * DEG));
      });
    });
  }
}

const CURL_SHARE: Readonly<Record<Joint, number>> = { 0: 0.4, 1: 0.35, 2: 0.25 };
