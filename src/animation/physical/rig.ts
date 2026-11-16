// The physical layer on a skeleton (ANQ3, SPEC §44.6). three.js only, no React.
//   - bodyFrame: the body's own frame in world (the pelvis' world rotation times its rest rotation⁻¹: the root's
//     rotation for a body standing as in its rest pose, turned with the pelvis when it lies or reclines);
//   - applyBodyRotations: the response rotations (degrees about that frame's axes: X = its left, Y = along the spine,
//     Z = its front) on the posed bones: local' = P⁻¹ · R · P · local, with P the parent's rotation relative to the
//     frame before any change (all parents are read first, so the order does not matter and the result is a pure
//     function of the posed skeleton);
//   - captureRagdoll: the ragdoll's points (ragdoll.ts) and the world rotations of the bones it drives, on the posed
//     skeleton (the bake's start);
//   - applyRagdoll: a baked frame on the bones, blended with the posed clips by a weight: the trunk turns with the
//     frame built from the hips and the chest, every limb segment aims at its child point (shortest arc after its
//     parent's turn), hands, feet, clavicles and the head ride their parents; the pelvis moves to its point. The thigh
//     and the upper arm also roll about their own axis so the knee's and the elbow's hinge (the calf's and forearm's
//     rest local X) lies across the bend the points show: the shin and forearm then bend in their hinge, the way the
//     ragdoll's limits allowed (limits.ts), never sideways or backward out of it.
import { type Bone, Euler, Matrix4, type Object3D, Quaternion, Vector3 } from 'three';
import { FULL_BEND, MIN_BEND } from './limits.ts';
import { POINT_COUNT, RAGDOLL_POINTS, type RagdollPoint } from './ragdoll.ts';
import type { Euler3 } from './responses.ts';

const DEG = Math.PI / 180;
const q = new Quaternion();
const qParent = new Quaternion();
const qRootInv = new Quaternion();
const qDelta = new Quaternion();
const euler = new Euler();

/** The body's frame in world into `out`: the pelvis' world rotation times its rest rotation⁻¹ (matrices current). */
export function bodyFrame(bones: ReadonlyMap<string, Bone>, pelvisRest: Quaternion | undefined, root: Object3D, out: Quaternion): Quaternion {
  const pelvis = bones.get('pelvis');
  if (!pelvis || !pelvisRest) return root.getWorldQuaternion(out);
  pelvis.getWorldQuaternion(out);
  return out.multiply(qParent.copy(pelvisRest).invert());
}

/** Applies body-frame rotations (bone → degrees XYZ) to the posed bones; the caller updates the matrices after. */
export function applyBodyRotations(bones: ReadonlyMap<string, Bone>, frame: Quaternion, rotations: ReadonlyMap<string, Euler3>): void {
  if (rotations.size === 0) return;
  qRootInv.copy(frame).invert();
  const parents = new Map<string, Quaternion>();
  for (const name of rotations.keys()) {
    const bone = bones.get(name);
    if (!bone?.parent) continue;
    bone.parent.getWorldQuaternion(qParent);
    parents.set(name, qRootInv.clone().multiply(qParent));
  }
  for (const [name, deg] of rotations) {
    const bone = bones.get(name);
    const p = parents.get(name);
    if (!bone || !p || (deg[0] === 0 && deg[1] === 0 && deg[2] === 0)) continue;
    q.setFromEuler(euler.set(deg[0] * DEG, deg[1] * DEG, deg[2] * DEG, 'XYZ'));
    // P⁻¹ · R · P
    qDelta.copy(p).invert().multiply(q).multiply(p);
    bone.quaternion.premultiply(qDelta).normalize();
  }
}

/** The bone of each ragdoll point; the head point sits 9 cm above the head joint (rest up). */
export const POINT_BONES: Readonly<Record<RagdollPoint, string>> = {
  pelvis: 'pelvis', chest: 'spine_03', neck: 'neck_01', head: 'head',
  shoulder_l: 'upperarm_l', elbow_l: 'lowerarm_l', wrist_l: 'hand_l', shoulder_r: 'upperarm_r', elbow_r: 'lowerarm_r', wrist_r: 'hand_r',
  hip_l: 'thigh_l', knee_l: 'calf_l', ankle_l: 'foot_l', hip_r: 'thigh_r', knee_r: 'calf_r', ankle_r: 'foot_r',
};
const HEAD_UP = 0.09;
const PI = Object.fromEntries(RAGDOLL_POINTS.map((n, i) => [n, i])) as Record<RagdollPoint, number>;

/** Driven bones in parent-first order, with how each turns: a trunk frame share, or aiming a segment, or riding. */
type Drive =
  | { bone: string; kind: 'trunk'; share: number }
  | { bone: string; kind: 'aim'; from: RagdollPoint; to: RagdollPoint; end?: RagdollPoint }
  | { bone: string; kind: 'ride' };

const DRIVES: readonly Drive[] = [
  { bone: 'pelvis', kind: 'trunk', share: 0 },
  { bone: 'spine_01', kind: 'trunk', share: 1 / 3 },
  { bone: 'spine_02', kind: 'trunk', share: 2 / 3 },
  { bone: 'spine_03', kind: 'trunk', share: 1 },
  { bone: 'neck_01', kind: 'aim', from: 'neck', to: 'head' },
  { bone: 'head', kind: 'ride' },
  ...(['l', 'r'] as const).flatMap((s): Drive[] => [
    { bone: `clavicle_${s}`, kind: 'ride' },
    { bone: `upperarm_${s}`, kind: 'aim', from: `shoulder_${s}`, to: `elbow_${s}`, end: `wrist_${s}` },
    { bone: `lowerarm_${s}`, kind: 'aim', from: `elbow_${s}`, to: `wrist_${s}` },
    { bone: `hand_${s}`, kind: 'ride' },
    { bone: `thigh_${s}`, kind: 'aim', from: `hip_${s}`, to: `knee_${s}`, end: `ankle_${s}` },
    { bone: `calf_${s}`, kind: 'aim', from: `knee_${s}`, to: `ankle_${s}` },
    { bone: `foot_${s}`, kind: 'ride' },
  ]),
];

/** The hinged limbs: the upper bone and its child (whose rest local X is the hinge). */
const HINGED: ReadonlyArray<readonly [string, string]> = [
  ['upperarm_l', 'lowerarm_l'], ['upperarm_r', 'lowerarm_r'], ['thigh_l', 'calf_l'], ['thigh_r', 'calf_r'],
];

/**
 * The elbow and knee hinges from the rest world rotations (restRotations): per upper bone, its child's rest local X
 * in the upper bone's local frame (the flexion axis: the child bends positively about it).
 */
export function limbHinges(rest: ReadonlyMap<string, Quaternion>): Map<string, Vector3> {
  const out = new Map<string, Vector3>();
  for (const [parent, child] of HINGED) {
    const rp = rest.get(parent);
    const rc = rest.get(child);
    if (rp && rc) out.set(parent, new Vector3(1, 0, 0).applyQuaternion(rc).applyQuaternion(rp.clone().invert()));
  }
  return out;
}

const hingeNow = new Vector3();
const bendNormal = new Vector3();
const across = new Vector3();
const roll = new Quaternion();

/**
 * Rolls an upper bone's world delta about its new direction `dir` (unit) so its child's hinge (`hinge`, in the bone's
 * local frame; `w0` its start world rotation) lies across the bend toward `child` (the child segment, any length): the
 * flexion normal dir × child. Fades in from MIN_BEND to FULL_BEND of bend (a straight limb has no bend plane).
 */
function alignHinge(delta: Quaternion, w0: Quaternion, hinge: Vector3, dir: Vector3, child: Vector3): void {
  const l = child.length();
  if (l < 1e-9) return;
  const bend = Math.acos(Math.min(1, Math.max(-1, dir.dot(child) / l))) / DEG;
  if (bend < MIN_BEND) return;
  bendNormal.crossVectors(dir, child).normalize();
  hingeNow.copy(hinge).applyQuaternion(roll.copy(delta).multiply(w0));
  hingeNow.addScaledVector(dir, -hingeNow.dot(dir));
  if (hingeNow.lengthSq() < 1e-12) return;
  hingeNow.normalize();
  const angle = Math.atan2(across.crossVectors(hingeNow, bendNormal).dot(dir), hingeNow.dot(bendNormal));
  const u = Math.min(1, (bend - MIN_BEND) / (FULL_BEND - MIN_BEND));
  delta.premultiply(roll.setFromAxisAngle(dir, angle * u * u * (3 - 2 * u)));
}

/** What the bake started from: its points and the world rotations of the driven bones (x, y, z, w each). */
export interface RagdollStart {
  points: Float32Array;
  rotations: Float32Array;
}

const v = new Vector3();
const m = new Matrix4();

/** The ragdoll points of the posed skeleton (world; matrices must be current) into `out`. */
export function capturePoints(bones: ReadonlyMap<string, Bone>, out: Float32Array): Float32Array {
  RAGDOLL_POINTS.forEach((point, i) => {
    const bone = bones.get(POINT_BONES[point]);
    if (!bone) return;
    if (point === 'head') {
      // Up from the head joint along the neck → head direction (the head's centre).
      const neck = bones.get('neck_01');
      bone.getWorldPosition(v);
      const base = neck ? neck.getWorldPosition(new Vector3()) : v.clone().setY(v.y - 0.1);
      const dir = v.clone().sub(base).normalize();
      v.addScaledVector(dir, HEAD_UP);
    } else {
      bone.getWorldPosition(v);
    }
    out[i * 3] = v.x;
    out[i * 3 + 1] = v.y;
    out[i * 3 + 2] = v.z;
  });
  return out;
}

/** The start of a bake on the posed skeleton (world; matrices must be current). */
export function captureRagdoll(bones: ReadonlyMap<string, Bone>): RagdollStart {
  const points = capturePoints(bones, new Float32Array(POINT_COUNT * 3));
  const rotations = new Float32Array(DRIVES.length * 4);
  DRIVES.forEach((d, i) => {
    const bone = bones.get(d.bone);
    if (bone) bone.getWorldQuaternion(q);
    else q.identity();
    rotations[i * 4] = q.x;
    rotations[i * 4 + 1] = q.y;
    rotations[i * 4 + 2] = q.z;
    rotations[i * 4 + 3] = q.w;
  });
  return { points, rotations };
}

const point = (a: ArrayLike<number>, p: RagdollPoint, out: Vector3): Vector3 => out.set(a[PI[p] * 3]!, a[PI[p] * 3 + 1]!, a[PI[p] * 3 + 2]!);

const basis = new Matrix4();
const side = new Vector3();
const up = new Vector3();
const fwd = new Vector3();
const a3 = new Vector3();
const b3 = new Vector3();

/** Orientation of a trunk part from its left-right axis and its up axis (up wins). */
function frameOf(left: Vector3, upward: Vector3, out: Quaternion): Quaternion {
  up.copy(upward).normalize();
  fwd.crossVectors(left, up).normalize();
  side.crossVectors(up, fwd).normalize();
  basis.makeBasis(side, up, fwd);
  return out.setFromRotationMatrix(basis);
}

/** World delta of a trunk part: frame now · frame at the start⁻¹. */
function trunkDelta(pts: ArrayLike<number>, start: ArrayLike<number>, l: RagdollPoint, r: RagdollPoint, lo: RagdollPoint, hi: RagdollPoint, out: Quaternion): Quaternion {
  const now = frameOf(point(pts, l, a3).sub(point(pts, r, b3)), point(pts, hi, new Vector3()).sub(point(pts, lo, new Vector3())), new Quaternion());
  const then = frameOf(point(start, l, a3).sub(point(start, r, b3)), point(start, hi, new Vector3()).sub(point(start, lo, new Vector3())), new Quaternion());
  return out.copy(now).multiply(then.invert());
}

const deltas = new Map<string, Quaternion>();
const worlds = new Map<string, Quaternion>();
const pelvisDelta = new Quaternion();
const chestDelta = new Quaternion();
const target = new Quaternion();
const parentWorld = new Quaternion();
const local = new Quaternion();
const pos = new Vector3();

/**
 * Poses the bones toward a baked frame `pts` (world points) by `weight` (0 = the clips, 1 = the ragdoll); `hinges`
 * (limbHinges) rolls the thighs and upper arms so the knees and elbows bend in their hinge. The matrices of the
 * skeleton's root chain must be current; the caller updates the bones' matrices after.
 */
export function applyRagdoll(bones: ReadonlyMap<string, Bone>, start: RagdollStart, pts: ArrayLike<number>, weight: number, hinges?: ReadonlyMap<string, Vector3>): void {
  if (!(weight > 0)) return;
  const w = Math.min(1, weight);
  trunkDelta(pts, start.points, 'hip_l', 'hip_r', 'pelvis', 'chest', pelvisDelta);
  trunkDelta(pts, start.points, 'shoulder_l', 'shoulder_r', 'chest', 'neck', chestDelta);
  deltas.clear();
  worlds.clear();
  DRIVES.forEach((d, i) => {
    const bone = bones.get(d.bone);
    if (!bone) return;
    const w0 = new Quaternion(start.rotations[i * 4], start.rotations[i * 4 + 1], start.rotations[i * 4 + 2], start.rotations[i * 4 + 3]);
    const parentDelta = (bone.parent && deltas.get(bone.parent.name)) || chestDelta;
    let delta: Quaternion;
    if (d.kind === 'trunk') {
      delta = d.share === 0 ? pelvisDelta.clone() : pelvisDelta.clone().slerp(chestDelta, d.share);
    } else if (d.kind === 'aim') {
      const d0 = point(start.points, d.to, a3).sub(point(start.points, d.from, b3)).normalize().applyQuaternion(parentDelta);
      const d1 = point(pts, d.to, new Vector3()).sub(point(pts, d.from, new Vector3())).normalize();
      delta = new Quaternion().setFromUnitVectors(d0, d1).multiply(parentDelta);
      const hinge = d.end ? hinges?.get(d.bone) : undefined;
      if (hinge && d.end) alignHinge(delta, w0, hinge, d1, point(pts, d.end, new Vector3()).sub(point(pts, d.to, b3)));
    } else {
      delta = parentDelta.clone();
    }
    deltas.set(d.bone, delta);
    target.copy(delta).multiply(w0);
    worlds.set(d.bone, target.clone());
    // Local = parent world⁻¹ · world (the parent's ragdoll world when it is driven, else its posed world).
    const pw = bone.parent ? worlds.get(bone.parent.name) : undefined;
    if (pw) parentWorld.copy(pw);
    else if (bone.parent) bone.parent.getWorldQuaternion(parentWorld);
    else parentWorld.identity();
    local.copy(parentWorld).invert().multiply(target);
    bone.quaternion.slerp(local, w);
    if (d.bone === 'pelvis' && bone.parent) {
      bone.parent.updateWorldMatrix(true, false);
      m.copy(bone.parent.matrixWorld).invert();
      pos.set(pts[0]!, pts[1]!, pts[2]!).applyMatrix4(m);
      bone.position.lerp(pos, w);
    }
  });
}

/** Saved local transforms of every bone (posing at another time and back). */
export function saveBones(bones: readonly Bone[]): Float32Array {
  const out = new Float32Array(bones.length * 7);
  bones.forEach((b, i) => {
    b.quaternion.toArray(out, i * 7);
    b.position.toArray(out, i * 7 + 4);
  });
  return out;
}

export function restoreBones(bones: readonly Bone[], saved: Float32Array): void {
  bones.forEach((b, i) => {
    b.quaternion.fromArray(saved, i * 7);
    b.position.fromArray(saved, i * 7 + 4);
  });
}

/** Turns a world direction into an Object3D's frame (yaw only): the root's yaw in radians. */
export function rootYaw(root: Object3D): number {
  root.getWorldQuaternion(q);
  v.set(0, 0, 1).applyQuaternion(q);
  return Math.atan2(v.x, v.z);
}

