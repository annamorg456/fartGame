// Joint measures of a posed skeleton (FLESH2, SPEC §39.4): elbow, knee and finger bends from the joint positions, and
// directions of the thighs, upper arms, chest and head in their parent's rest frame (the parent's rotation relative to
// rest undone), so the measures are independent of where the character stands or faces. Rest frame: X = the body's
// left, Y up, Z front. three.js math only.
import { Matrix4, Quaternion, type Skeleton, Vector3 } from 'three';
import type { JointAngles } from './flex.ts';

type Vec3 = [number, number, number];

const M = new Matrix4();
const Q = new Quaternion();
const QI = new Quaternion();
const A = new Vector3();
const B = new Vector3();
const C = new Vector3();
const D = new Vector3();

const clamp1 = (v: number): number => Math.min(1, Math.max(-1, v));

const indices = new WeakMap<Skeleton, Map<string, number>>();

function boneIndex(skeleton: Skeleton, name: string): number {
  let map = indices.get(skeleton);
  if (!map) {
    map = new Map(skeleton.bones.map((b, i) => [b.name, i]));
    indices.set(skeleton, map);
  }
  return map.get(name) ?? -1;
}

function position(skeleton: Skeleton, name: string, out: Vector3): boolean {
  const bone = skeleton.bones[boneIndex(skeleton, name)];
  if (!bone) return false;
  out.setFromMatrixPosition(bone.matrixWorld);
  return true;
}

/** Rotation of a bone relative to its rest (bind) pose. */
function restRotation(skeleton: Skeleton, name: string, out: Quaternion): Quaternion {
  const i = boneIndex(skeleton, name);
  const bone = skeleton.bones[i];
  const inverse = skeleton.boneInverses[i];
  if (!bone || !inverse) return out.identity();
  M.multiplyMatrices(bone.matrixWorld, inverse).extractRotation(M);
  return out.setFromRotationMatrix(M);
}

/** Angle between the segments a→b and b→c (0 = straight); `fallback` when a joint is missing. */
function bend(skeleton: Skeleton, a: string, b: string, c: string, fallback: number): number {
  if (!position(skeleton, a, A) || !position(skeleton, b, B) || !position(skeleton, c, C)) return fallback;
  D.subVectors(B, A).normalize();
  C.sub(B).normalize();
  return Math.acos(clamp1(D.dot(C)));
}

/** Direction a→b in the rest frame of `frame` (its rest-relative rotation undone). */
function directionIn(skeleton: Skeleton, frame: string, a: string, b: string, out: Vector3): boolean {
  if (!position(skeleton, a, A) || !position(skeleton, b, B)) return false;
  QI.copy(restRotation(skeleton, frame, Q)).invert();
  out.subVectors(B, A).normalize().applyQuaternion(QI);
  return true;
}

const restBend = (j: Readonly<Record<string, Vec3>>, a: string, b: string, c: string): number => {
  const pa = j[a];
  const pb = j[b];
  const pc = j[c];
  if (!pa || !pb || !pc) return 0;
  D.set(pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]).normalize();
  C.set(pc[0] - pb[0], pc[1] - pb[1], pc[2] - pb[2]).normalize();
  return Math.acos(clamp1(D.dot(C)));
};

/** Every measure the flex, crease and breathing rules use (radians). Call after the skeleton's world matrices update. */
export function measureAngles(skeleton: Skeleton, joints: Readonly<Record<string, Vec3>>): JointAngles {
  const two = (f: (side: 'l' | 'r', sign: number) => number): [number, number] => [f('l', 1), f('r', -1)];
  const dir = new Vector3();
  const elbow = two((s) => bend(skeleton, `upperarm_${s}`, `lowerarm_${s}`, `hand_${s}`, 0.6));
  const knee = two((s) => bend(skeleton, `thigh_${s}`, `calf_${s}`, `foot_${s}`, 0.1));
  const grip = two((s) => bend(skeleton, `hand_${s}`, `middle_01_${s}`, `middle_03_${s}`, 0.3));
  const footPoint = two((s) => restBend(joints, `calf_${s}`, `foot_${s}`, `ball_${s}`) - bend(skeleton, `calf_${s}`, `foot_${s}`, `ball_${s}`, 0));
  const hipFlex: [number, number] = [0, 0];
  const hipSpread: [number, number] = [0, 0];
  const armRaise: [number, number] = [0.7, 0.7];
  const armForward: [number, number] = [0, 0];
  const armAcross: [number, number] = [0, 0];
  (['l', 'r'] as const).forEach((s, i) => {
    const sign = s === 'l' ? 1 : -1;
    if (directionIn(skeleton, 'pelvis', `thigh_${s}`, `calf_${s}`, dir)) {
      hipFlex[i] = Math.atan2(dir.z, -dir.y);
      hipSpread[i] = Math.atan2(sign * dir.x, -dir.y);
    }
    if (directionIn(skeleton, 'spine_03', `upperarm_${s}`, `lowerarm_${s}`, dir)) {
      armRaise[i] = Math.acos(clamp1(-dir.y));
      armForward[i] = Math.asin(clamp1(dir.z));
      armAcross[i] = dir.z > 0 ? Math.max(0, Math.asin(clamp1(-sign * dir.x))) : 0;
    }
  });
  // Trunk: chest relative to the pelvis, head relative to the chest.
  restRotation(skeleton, 'pelvis', QI).invert();
  const chest = restRotation(skeleton, 'spine_03', new Quaternion());
  const rel = QI.clone().multiply(chest);
  const up = new Vector3(0, 1, 0).applyQuaternion(rel);
  const front = new Vector3(0, 0, 1).applyQuaternion(rel);
  const head = restRotation(skeleton, 'head', new Quaternion());
  const headRel = chest.clone().invert().multiply(head);
  const face = new Vector3(0, 0, 1).applyQuaternion(headRel);
  return {
    elbow, knee, hipFlex, hipSpread, armRaise, armForward, armAcross, grip, footPoint,
    spineFlex: Math.atan2(up.z, up.y),
    spineTwist: Math.atan2(front.x, front.z),
    neckYaw: Math.atan2(face.x, face.z),
    neckPitch: Math.atan2(-face.y, Math.hypot(face.x, face.z)),
  };
}
