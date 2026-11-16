// Analytic two-bone IK (SPEC §8.3 step 5, §28.4, BL2): hip/knee/ankle (or shoulder/elbow/wrist) positions in, the
// solved knee and ankle out (pure), plus `applyTwoBone`, which turns a three.js bone chain onto the solution with world
// rotations (upper bone, then lower bone) and keeps the end bone's world orientation (feet stay flat). The bed
// actions plant feet with it (viewport/bed/bedAdaptation.ts). Follow-up #44: with a `hinge` the upper bone also twists
// about itself so the middle joint bends in its own plane (an elbow or knee never bends sideways), and `maxReach`
// keeps the limb from locking straight.
import { type Object3D, Quaternion, Vector3 } from 'three';

export type Vec3 = [number, number, number];

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: Vec3): number => Math.sqrt(dot(a, a));
const norm = (a: Vec3): Vec3 => {
  const l = len(a);
  return l > 1e-9 ? scale(a, 1 / l) : [0, 0, 0];
};

export interface TwoBoneSolution {
  knee: Vec3;
  ankle: Vec3;
  /** Unit flexion axis of the solved middle joint: a positive rotation about it turns hip → knee toward knee → ankle. */
  axis: Vec3;
}

/**
 * Two-bone IK: hip `a`, knee `b`, ankle `c` (current), ankle target `t`. The bone lengths stay fixed, the target is
 * clamped to the reachable range, and the knee bends toward `pole` (default: where the knee points now).
 */
export function solveTwoBone(a: Vec3, b: Vec3, c: Vec3, t: Vec3, pole?: Vec3): TwoBoneSolution {
  const l1 = len(sub(b, a));
  const l2 = len(sub(c, b));
  const toTarget = sub(t, a);
  const dist = Math.min(Math.max(len(toTarget), Math.abs(l1 - l2) + 1e-6), l1 + l2 - 1e-6);
  const dir = norm(toTarget);
  const ankle = add(a, scale(dir, dist));
  // Law of cosines: distance from the hip along dir to the knee's foot point, and the knee's offset from the line.
  const along = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const bendHint = sub(pole ?? b, a);
  let bend = sub(bendHint, scale(dir, dot(bendHint, dir)));
  if (len(bend) < 1e-6) bend = Math.abs(dir[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  bend = norm(sub(bend, scale(dir, dot(bend, dir))));
  const knee = add(add(a, scale(dir, along)), scale(bend, h));
  // (knee − a) × (ankle − knee) = h · dist · (bend × dir): defined by the pole even for a straight limb.
  return { knee, ankle, axis: norm(cross(bend, dir)) };
}

export interface TwoBoneOptions {
  /** World point the middle joint bends toward (blended with the current bend by the weight). */
  pole?: Vec3 | undefined;
  /** The end keeps its world orientation (default; a planted foot stays flat) or follows the lower bone ('local'). */
  keepEnd?: 'world' | 'local';
  /**
   * Flexion hinge of the middle joint in the upper bone's local frame (see restHinge, hinge.ts): the upper bone twists
   * about itself, by the weight, so the joint bends about this axis only.
   */
  hinge?: Vector3 | null | undefined;
  /** Largest root → end distance as a fraction of the chain length (the target is pulled in before the blend). */
  maxReach?: number | undefined;
  /** Smallest root → end distance as a fraction of the chain length (the middle joint never folds past it). */
  minReach?: number | undefined;
}

const qa = new Quaternion();
const qb = new Quaternion();
const va = new Vector3();
const vb = new Vector3();
const vc = new Vector3();

/** Rotates a node by a world-space rotation `q` (applied after its current world rotation) and updates its matrices. */
export function rotateWorld(node: Object3D, q: Quaternion): void {
  const parent = node.parent;
  const parentWorld = parent ? parent.getWorldQuaternion(qa) : qa.identity();
  const world = qb.copy(parentWorld).multiply(node.quaternion);
  const next = q.clone().multiply(world);
  node.quaternion.copy(parentWorld.clone().invert().multiply(next)).normalize();
  node.updateMatrixWorld(true);
}

const position = (node: Object3D): Vec3 => {
  node.getWorldPosition(va);
  return [va.x, va.y, va.z];
};

/** The target moved along its direction from the root `a` into [min, max] fractions of the chain length. */
function clampReach(a: Vec3, b: Vec3, c: Vec3, target: Vec3, min: number | undefined, max: number | undefined): Vec3 {
  if (min === undefined && max === undefined) return target;
  const chain = len(sub(b, a)) + len(sub(c, b));
  const d = sub(target, a);
  const l = len(d);
  if (l < 1e-9) return target;
  const k = Math.min(max ?? Infinity, Math.max(min ?? 0, l / chain)) * chain;
  return add(a, scale(d, k / l));
}

/**
 * Twists `upper` about its own direction `along` (world, unit) by w, so the lower bone's direction `next` lies in the
 * plane the carried hinge flexes it in. The hinge keeps its tilt toward the upper bone (the carrying angle): it is
 * turned to the unit axis normal to `next` with that tilt, nearest the bend normal `axis` (just the bend normal while
 * the limb is too straight for that).
 */
function twistToHinge(upper: Object3D, hinge: Vector3, along: Vec3, next: Vec3, axis: Vec3, w: number): void {
  const h = vc.copy(hinge).applyQuaternion(upper.getWorldQuaternion(qa));
  const d = va.set(along[0], along[1], along[2]);
  const tilt = h.dot(d);
  h.addScaledVector(d, -tilt);
  if (h.lengthSq() < 1e-10) return;
  h.normalize();
  const want = vb.set(axis[0], axis[1], axis[2]);
  const cos = dot(next, along);
  const sin = Math.sqrt(Math.max(0, 1 - cos * cos));
  if (sin > Math.abs(tilt) + 1e-3) {
    // In the bend plane: p ⟂ along toward `next`; the hinge h1·along + h2·p + h3·axis with h1 = tilt and ⟂ next.
    const p = norm(sub(next, scale(along, cos)));
    const h2 = (-tilt * cos) / sin;
    const h3 = Math.sqrt(Math.max(0, 1 - tilt * tilt - h2 * h2));
    want.set(p[0] * h2 + axis[0] * h3, p[1] * h2 + axis[1] * h3, p[2] * h2 + axis[2] * h3).normalize();
  }
  const angle = Math.atan2(new Vector3().crossVectors(h, want).dot(d), h.dot(want));
  if (Math.abs(angle) < 1e-6) return;
  rotateWorld(upper, new Quaternion().setFromAxisAngle(d.clone(), angle * w));
}

/**
 * Moves the end of a two-bone chain toward `target` (world) by `weight` (0–1): the upper bone turns so the middle joint
 * lands on the solved knee (and, with a hinge, twists so the knee bends in its plane), then the lower bone so the end
 * lands on the solved ankle; the end keeps its world rotation unless 'local'. Returns the distance still left to the
 * (weighted) target.
 */
export function applyTwoBone(upper: Object3D, lower: Object3D, end: Object3D, target: Vec3, weight = 1, opts: TwoBoneOptions = {}): number {
  if (weight <= 0) return 0;
  const a = position(upper);
  const b = position(lower);
  const c = position(end);
  const full = clampReach(a, b, c, target, opts.minReach, opts.maxReach);
  const wanted: Vec3 = [c[0] + (full[0] - c[0]) * weight, c[1] + (full[1] - c[1]) * weight, c[2] + (full[2] - c[2]) * weight];
  const endWorld = end.getWorldQuaternion(new Quaternion());
  // QR1: a pole (world point) the middle joint bends toward, blended with the current bend by the weight.
  const pole: Vec3 | undefined = opts.pole
    ? [b[0] + (opts.pole[0] - b[0]) * weight, b[1] + (opts.pole[1] - b[1]) * weight, b[2] + (opts.pole[2] - b[2]) * weight]
    : undefined;
  const { knee, ankle, axis } = solveTwoBone(a, b, c, wanted, pole);
  const turn = (from: Vec3, to: Vec3, pivot: Vec3): Quaternion => {
    va.set(from[0] - pivot[0], from[1] - pivot[1], from[2] - pivot[2]).normalize();
    vb.set(to[0] - pivot[0], to[1] - pivot[1], to[2] - pivot[2]).normalize();
    return new Quaternion().setFromUnitVectors(va, vb);
  };
  rotateWorld(upper, turn(b, knee, a));
  if (opts.hinge) twistToHinge(upper, opts.hinge, norm(sub(knee, a)), norm(sub(ankle, knee)), axis, weight);
  const b2 = position(lower);
  rotateWorld(lower, turn(position(end), ankle, b2));
  // The end keeps its world orientation (a planted foot stays flat), or (QR1 'local') follows the lower bone.
  if (opts.keepEnd !== 'local') {
    const lowerWorld = lower.getWorldQuaternion(new Quaternion());
    end.quaternion.copy(lowerWorld.invert().multiply(endWorld)).normalize();
  }
  end.updateMatrixWorld(true);
  const r = position(end);
  return Math.hypot(r[0] - wanted[0], r[1] - wanted[1], r[2] - wanted[2]);
}
