// Where the leash's parts are in the viewport (SPEC §49.4). three.js only, no React.
// - The cuffs: from the wearer's posed hand and lower-arm joints (rope.ts cuffCenter), sized from the body's hand
//   proxy radius (rope.ts cuffRadius).
// - The handle: in a hand it sits in the fist and turns with the hand: a grip frame measured on the bind pose (hand,
//   middle, index and pinky joints, as the hand sockets of §7.4), so it follows the wrist on every rig roll; the loop's
//   top is in the fist and the snap hangs toward the fingers. Rigs without finger joints fall back to the bone's
//   position turned like the character root (as the hose end). The loop then swings about the fist: it hangs down
//   while the lead is slack and turns toward the cuffs as it pulls taut, at most `MAX_SWING` off the hand's axis.
//   Object and free targets are the hose end's (gasMaskFrames.ts targetPose); a key change blends from the previous
//   target.
import { Matrix4, type Object3D, Quaternion, type Skeleton, type SkinnedMesh, Vector3 } from 'three';
import type { Id, SceneDoc } from '../../document/types.ts';
import type { EndSample, HoseTarget, Vec3 } from '../../interaction/pranks/gasMask/model.ts';
import { isHandTarget } from '../../interaction/pranks/leash/model.ts';
import { createFrame } from '../../particles/path.ts';
import { boneFrame } from '../particles/frames.ts';
import { rootOf } from '../objects.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';
import { targetPose } from './gasMaskFrames.ts';

/** Where the lead ties on to the handle (its snap's lower eye, handle-local) and the way it leaves (into the rope). */
export const HANDLE_RING = new Vector3(0, 0, 0);
export const HANDLE_RING_DIR = new Vector3(0, -1, 0);
/** Handle-local height of the loop's top, where the fist closes (m; the asset's strap centreline). */
export const HANDLE_GRIP_Y = 0.2;
/** The fist's centre in the grip frame: along the hand from the wrist joint and out of the palm (m). */
export const FIST = { along: 0.058, off: 0.022 };
/** Fallback (no finger joints): the handle below the wrist joint, in the character's space (m). */
const FALLBACK_OFFSET: Vec3 = [0, -HANDLE_GRIP_Y - 0.04, 0.03];
/** The most a held handle swings off the hand's axis (rad, 75°). */
export const MAX_SWING = (75 * Math.PI) / 180;

/** The lead's pull on a held handle: where the lead starts (the cuffs' link) and its length; null = it hangs down. */
export interface HandlePull {
  point: Vector3;
  length: number;
}

interface HandGrip {
  /** The handle's transform in the hand bone's local space. */
  local: Matrix4;
  /** The bone inverse it was measured from (re-measured when the body changes its bind joints). */
  inverse: Matrix4;
  stamp: Float64Array;
}

const grips = new WeakMap<Object3D, HandGrip | null>();

function bindPosition(skeleton: Skeleton, name: string, out: Vector3): boolean {
  const i = skeleton.bones.findIndex((b) => b.name === name);
  const inverse = i >= 0 ? skeleton.boneInverses[i] : undefined;
  if (!inverse) return false;
  out.setFromMatrixPosition(new Matrix4().copy(inverse).invert());
  return true;
}

const hand = new Vector3();
const middle = new Vector3();
const index = new Vector3();
const pinky = new Vector3();
const along = new Vector3();
const across = new Vector3();
const palm = new Vector3();
const ax = new Vector3();
const az = new Vector3();
const origin = new Vector3();

/** The handle's bind-space frame in a fist: x across the palm, y toward the wrist (loop up), z into the palm. */
function measureGrip(skeleton: Skeleton, side: 'l' | 'r', inverse: Matrix4): Matrix4 | null {
  if (!bindPosition(skeleton, `hand_${side}`, hand) || !bindPosition(skeleton, `middle_01_${side}`, middle)
    || !bindPosition(skeleton, `index_01_${side}`, index) || !bindPosition(skeleton, `pinky_01_${side}`, pinky)) return null;
  along.subVectors(middle, hand).normalize();
  across.subVectors(pinky, index);
  palm.crossVectors(across, along).multiplyScalar(side === 'l' ? 1 : -1).normalize();
  ax.crossVectors(along, palm).normalize();
  az.crossVectors(ax, along).normalize();
  // The fist's centre holds the loop's top; the handle's origin (the snap) is HANDLE_GRIP_Y further toward the fingers.
  origin.copy(hand).addScaledVector(along, FIST.along).addScaledVector(az, FIST.off).addScaledVector(along, HANDLE_GRIP_Y);
  const frame = new Matrix4().makeBasis(ax, along.clone().negate(), az.clone().negate()).setPosition(origin);
  return new Matrix4().copy(inverse).multiply(frame);
}

function skeletonOf(root: Object3D, bone: Object3D): { skeleton: Skeleton; index: number } | null {
  let found: { skeleton: Skeleton; index: number } | null = null;
  root.traverse((o) => {
    if (found || !(o as SkinnedMesh).isSkinnedMesh) return;
    const mesh = o as SkinnedMesh;
    const i = mesh.skeleton.bones.indexOf(bone as never);
    if (i >= 0 && mesh.skeleton.boneInverses[i]) found = { skeleton: mesh.skeleton, index: i };
  });
  return found;
}

/** The hand grip of a hand bone (cached; null for rigs without finger joints). */
function gripOf(characterId: Id, bone: Object3D, side: 'l' | 'r'): HandGrip | null {
  const cached = grips.get(bone);
  if (cached) {
    const e = cached.inverse.elements;
    if (e[12] === cached.stamp[0] && e[13] === cached.stamp[1] && e[14] === cached.stamp[2]) return cached;
  } else if (cached === null) return null;
  const root = rootOf(characterId);
  const found = root ? skeletonOf(root, bone) : null;
  const inverse = found?.skeleton.boneInverses[found.index];
  const local = found && inverse ? measureGrip(found.skeleton, side, inverse) : null;
  const grip = local && inverse ? { local, inverse, stamp: Float64Array.of(inverse.elements[12] ?? 0, inverse.elements[13] ?? 0, inverse.elements[14] ?? 0) } : null;
  // A rig without finger joints is remembered; a missing root is retried next frame.
  if (root) grips.set(bone, grip);
  return grip;
}

const world = new Matrix4();
const scale = new Vector3();
const nudge = new Vector3();
const frame = createFrame();
const fist = new Vector3();
const hang = new Vector3();
const want = new Vector3();
const toLink = new Vector3();
const swingQ = new Quaternion();
const IDENTITY = new Quaternion();

/** Swings a held handle about the fist: down while slack, toward `pull` as the lead pulls taut (deterministic). */
function swing(outP: Vector3, outQ: Quaternion, pull: HandlePull | null): void {
  fist.set(0, HANDLE_GRIP_Y, 0).applyQuaternion(outQ).add(outP);
  hang.set(0, -1, 0).applyQuaternion(outQ);
  want.set(0, -1, 0);
  if (pull && pull.length > 0) {
    toLink.subVectors(pull.point, fist);
    const dist = toLink.length();
    const x = Math.min(1, Math.max(0, (dist / pull.length - 0.85) / 0.15));
    const k = x * x * (3 - 2 * x);
    if (dist > 1e-4 && k > 0) {
      want.lerp(toLink.divideScalar(dist), k);
      if (want.lengthSq() < 1e-8) want.copy(toLink);
      want.normalize();
    }
  }
  swingQ.setFromUnitVectors(hang, want);
  const angle = 2 * Math.acos(Math.min(1, Math.abs(swingQ.w)));
  if (angle > MAX_SWING) swingQ.slerpQuaternions(IDENTITY, swingQ, MAX_SWING / angle);
  outQ.premultiply(swingQ);
  outP.copy(fist).sub(nudge.set(0, HANDLE_GRIP_Y, 0).applyQuaternion(outQ));
}

/** The handle's world pose in a hand (false while the character is not built). */
function handPose(target: Extract<HoseTarget, { type: 'bone' }>, outP: Vector3, outQ: Quaternion, pull: HandlePull | null): boolean {
  const side = target.bone === 'hand_l' ? 'l' : 'r';
  const bone = characterRuntimes.get(target.characterId)?.boneWorld(target.bone);
  const grip = bone ? gripOf(target.characterId, bone, side) : null;
  if (bone && grip) {
    bone.updateWorldMatrix(true, false);
    world.multiplyMatrices(bone.matrixWorld, grip.local).decompose(outP, outQ, scale);
    outP.add(nudge.set(...target.offset).applyQuaternion(outQ));
  } else {
    const o = target.offset;
    if (!boneFrame(target.characterId, target.bone, [FALLBACK_OFFSET[0] + o[0], FALLBACK_OFFSET[1] + o[1], FALLBACK_OFFSET[2] + o[2]], frame)) return false;
    outP.set(...frame.position);
    outQ.set(...frame.quaternion);
  }
  swing(outP, outQ, pull);
  return true;
}

/** The world pose of one handle target (false when its character or object is not in the scene). */
export function handleTargetPose(
  target: HoseTarget, handleId: Id, scene: SceneDoc, outP: Vector3, outQ: Quaternion, pull: HandlePull | null = null,
): boolean {
  return isHandTarget(target) ? handPose(target, outP, outQ, pull) : targetPose(target, handleId, scene, outP, outQ);
}

const fromP = new Vector3();
const fromQ = new Quaternion();

/** The handle's world pose at a sampled key state (blending from the previous target). */
export function handlePose(
  sample: EndSample, handleId: Id, scene: SceneDoc, outP: Vector3, outQ: Quaternion, pull: HandlePull | null = null,
): boolean {
  if (!handleTargetPose(sample.target, handleId, scene, outP, outQ, pull)) return false;
  if (sample.from && sample.blend < 1 && handleTargetPose(sample.from, handleId, scene, fromP, fromQ, pull)) {
    outP.lerpVectors(fromP, outP, sample.blend);
    outQ.slerpQuaternions(fromQ, outQ, sample.blend);
  }
  return true;
}

const joint = new Vector3();

/** A posed joint's world position into `out` (false when the bone is missing). */
export function jointWorld(characterId: Id, bone: string, out: Vec3): boolean {
  const node = characterRuntimes.get(characterId)?.boneWorld(bone);
  if (!node) return false;
  node.updateWorldMatrix(true, false);
  node.getWorldPosition(joint);
  out[0] = joint.x; out[1] = joint.y; out[2] = joint.z;
  return true;
}
