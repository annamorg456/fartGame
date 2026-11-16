// Where the gas mask and its hose end are in the viewport (SPEC §23.8, P7). three.js only, no React.
// - The mask sits on the wearer's face from the head bone's bind pose: (head world × inverse bind) maps the bind-space
//   eye point (the midpoint of the body's `eyes` mesh, else the head joint plus a fixed offset; plus the fit nudges) to
//   the world, so the mask follows the head
//   on every body (BODY2 joint offsets move the bind joints) and turns with it. Imported rigs without a skinned head
//   fall back to the head bone's position turned like the character root.
// - The hose end goes to its target's frame (a bone: the bone plus a character-space offset, turned like the
//   character; an object: a local point; free: its own transform at the playhead), blending from the previous target
//   after a key.
// - Follow-up #45 (SPEC §49.3): a mask carried in a hand sits in the hand's grip frame through the hand bone's bind
//   pose (hand world × inverse bind × grip), so it turns with the wrist; other carry targets are placed like the end.
import { Euler, Matrix4, type Object3D, Quaternion, type Skeleton, type SkinnedMesh, Vector3 } from 'three';
import type { MaskInfo } from '../../assets/manifest.ts';
import { gripBasis, gripJoints } from '../../animation/attach/handSockets.ts';
import type { CharacterEntity, Id, SceneDoc, Transform } from '../../document/types.ts';
import { type EndSample, type HoseTarget, type MaskFit } from '../../interaction/pranks/gasMask/model.ts';
import { createFrame } from '../../particles/path.ts';
import { boneFrame } from '../particles/frames.ts';
import { rootOf } from '../objects.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';

/** The eye midpoint in the head's bind space, from the head joint (m; up, forward). */
export const EYE_OFFSET = new Vector3(0, 0.078, 0.064);
/** Size factor on female heads (P7 review: 0.95 let a nose tip poke through; the mask is sized to clear both). */
export const FEMALE_FIT = 1;
/** The mask sits this far in front of the eyeballs' midpoint (m): clears the nose tip on every face preset tried. */
export const FACE_CLEARANCE = 0.004;
/** Mask-local points (glTF axes) of the P7 build; follow-up #33 masks carry their own (`maskSockets`). */
export const MASK_PORT = new Vector3(0, -0.089, 0.0739);
export const MASK_PORT_DIR = new Vector3(0, -0.4711, 0.8821).normalize();
export const MASK_CANISTER = new Vector3(0.0965, -0.0711, 0.0462);
export const MASK_EYES: ReadonlyArray<{ center: Vector3; normal: Vector3 }> = [
  { center: new Vector3(0.034, 0.002, 0.0395), normal: new Vector3(0.3659, 0.2142, 0.9057).normalize() },
  { center: new Vector3(-0.034, 0.002, 0.0395), normal: new Vector3(-0.3659, 0.2142, 0.9057).normalize() },
];
export const EYE_RADIUS = 0.022;

/** A mask's hose connector, filter and eye windows in its local axes. */
export interface MaskSockets {
  port: Vector3;
  portDir: Vector3;
  canister: Vector3;
  eyes: ReadonlyArray<{ center: Vector3; normal: Vector3 }>;
  eyeRadius: number;
}

const P7_SOCKETS: MaskSockets = { port: MASK_PORT, portDir: MASK_PORT_DIR, canister: MASK_CANISTER, eyes: MASK_EYES, eyeRadius: EYE_RADIUS };
const socketCache = new WeakMap<MaskInfo, MaskSockets>();
const vec = (a: readonly number[]): Vector3 => new Vector3(a[0], a[1], a[2]);

/** Follow-up #33: the sockets of a mask asset from its manifest entry (the same object while the entry is). */
export function maskSockets(info: MaskInfo | undefined): MaskSockets {
  if (!info) return P7_SOCKETS;
  let sockets = socketCache.get(info);
  if (!sockets) {
    sockets = {
      port: vec(info.port), portDir: vec(info.portDir).normalize(), canister: vec(info.canister), eyeRadius: info.eyeRadius,
      eyes: info.eyes.map((e) => ({ center: vec(e.center), normal: vec(e.normal).normalize() })),
    };
    socketCache.set(info, sockets);
  }
  return sockets;
}
/** Hose end: where the hose leaves the connector (local) and which way (local −Z). */
export const END_HOSE_AT = new Vector3(0, 0, -0.05);
export const END_HOSE_DIR = new Vector3(0, 0, -1);

interface HeadBinding {
  skeleton: Skeleton;
  index: number;
  /** The eyeballs' midpoint in bind space (the body's `eyes` mesh), or null (then the head joint + EYE_OFFSET). */
  eyes: Vector3 | null;
}

const bindings = new WeakMap<Object3D, HeadBinding>();

/** The bind-space midpoint of a skinned `eyes` mesh (its geometry bounds through its bind matrix). */
function eyeMidpoint(mesh: SkinnedMesh): Vector3 | null {
  const geometry = mesh.geometry;
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  if (!box || box.isEmpty()) return null;
  return box.getCenter(new Vector3()).applyMatrix4(mesh.bindMatrix);
}

function headBinding(root: Object3D, head: Object3D): HeadBinding | null {
  const cached = bindings.get(root);
  if (cached && cached.skeleton.bones[cached.index] === head && cached.eyes) return cached;
  let found: HeadBinding | null = null;
  let eyes: Vector3 | null = null;
  root.traverse((o) => {
    if (!(o as SkinnedMesh).isSkinnedMesh) return;
    const mesh = o as SkinnedMesh;
    if (mesh.name === 'eyes' && !eyes) eyes = eyeMidpoint(mesh);
    if (found) return;
    const index = mesh.skeleton.bones.indexOf(head as never);
    if (index >= 0 && mesh.skeleton.boneInverses[index]) found = { skeleton: mesh.skeleton, index, eyes: null };
  });
  if (found) {
    (found as HeadBinding).eyes = eyes;
    bindings.set(root, found);
  }
  return found;
}

const bindInv = new Matrix4();
const bindHead = new Vector3();
const local = new Matrix4();
const frame = createFrame();
const q = new Quaternion();
const p = new Vector3();
const s = new Vector3();

/** The world matrix of a mask worn by `character` (false while the character is not built). */
export function faceMatrix(character: CharacterEntity, fit: MaskFit, propScale: number, out: Matrix4): boolean {
  const runtime = characterRuntimes.get(character.id);
  const root = rootOf(character.id);
  const head = runtime?.boneWorld('head');
  if (!root || !head) return false;
  const scale = fit.scale * propScale * (character.source.sex === 'female' ? FEMALE_FIT : 1);
  const binding = headBinding(root, head);
  head.updateWorldMatrix(true, false);
  if (binding) {
    const inverse = binding.skeleton.boneInverses[binding.index] as Matrix4;
    if (binding.eyes) p.copy(binding.eyes);
    else p.copy(bindHead.setFromMatrixPosition(bindInv.copy(inverse).invert())).add(EYE_OFFSET);
    p.y += fit.up;
    p.z += fit.forward + FACE_CLEARANCE;
    local.compose(p, q.identity(), s.setScalar(scale));
    out.multiplyMatrices(head.matrixWorld, inverse).multiply(local);
    return true;
  }
  if (!boneFrame(character.id, 'head', [0, EYE_OFFSET.y + fit.up, EYE_OFFSET.z + fit.forward], frame)) return false;
  out.compose(p.set(...frame.position), q.set(...frame.quaternion), s.setScalar(scale));
  return true;
}

const e = new Euler();
const DEG = Math.PI / 180;

function transformPose(t: Transform, outP: Vector3, outQ: Quaternion): void {
  outP.set(...t.position);
  outQ.setFromEuler(e.set(t.rotationDeg[0] * DEG, t.rotationDeg[1] * DEG, t.rotationDeg[2] * DEG, 'XYZ'));
}

/** The world pose of one hose target (false when its character or object is not in the scene). */
export function targetPose(target: HoseTarget, endId: Id, scene: SceneDoc, outP: Vector3, outQ: Quaternion): boolean {
  if (target.type === 'bone') {
    if (!boneFrame(target.characterId, target.bone, target.offset, frame)) return false;
    outP.set(...frame.position);
    outQ.set(...frame.quaternion);
    return true;
  }
  if (target.type === 'object') {
    const root = rootOf(target.id);
    if (!root) return false;
    root.updateWorldMatrix(true, false);
    outP.set(...target.offset).applyMatrix4(root.matrixWorld);
    root.getWorldQuaternion(outQ);
    return true;
  }
  const end = scene.entities[endId];
  if (!end) return false;
  transformPose(end.transform, outP, outQ);
  return true;
}

const fromP = new Vector3();
const fromQ = new Quaternion();

/** The free end's world pose at a sampled key state (blending from the previous target). */
export function endPose(sample: EndSample, endId: Id, scene: SceneDoc, outP: Vector3, outQ: Quaternion): boolean {
  if (!targetPose(sample.target, endId, scene, outP, outQ)) return false;
  if (sample.from && sample.blend < 1 && targetPose(sample.from, endId, scene, fromP, fromQ)) {
    outP.lerpVectors(fromP, outP, sample.blend);
    outQ.slerpQuaternions(fromQ, outQ, sample.blend);
  }
  return true;
}

/**
 * Follow-up #45: how a hand holds the mask, in its grip frame (+Y toward the fingers, +Z out of the palm): by the top
 * edge in the fingers, the mask hanging past the fingertips, 2 cm toward the back of the hand (off the thigh), its front
 * forward on a hanging arm (mirrored per side). Tune by eye; a carry key's offset nudges it in the grip frame.
 */
export const MASK_HOLD = { along: 0.18, off: -0.02, front: 0.02 };

interface HandBinding {
  skeleton: Skeleton;
  index: number;
  /** The grip frame in bind space (at MASK_HOLD along / off). */
  grip: Matrix4;
  /** The mask's frame in the grip frame. */
  hold: Matrix4;
}

const handBindings = new WeakMap<Object3D, Map<string, HandBinding>>();

function handBinding(root: Object3D, hand: Object3D, side: 'l' | 'r'): HandBinding | null {
  let bySide = handBindings.get(root);
  if (!bySide) handBindings.set(root, (bySide = new Map()));
  const cached = bySide.get(side);
  if (cached && cached.skeleton.bones[cached.index] === hand) return cached;
  let found: HandBinding | null = null;
  root.traverse((o) => {
    const mesh = o as SkinnedMesh;
    if (found || !mesh.isSkinnedMesh) return;
    const index = mesh.skeleton.bones.indexOf(hand as never);
    const joints = index >= 0 && mesh.skeleton.boneInverses[index] ? gripJoints(mesh.skeleton, side) : null;
    if (!joints) return;
    const grip = gripBasis(...joints, side, MASK_HOLD.along, MASK_HOLD.off);
    // Mask axes in the grip frame: up toward the wrist, its thin side across the palm, its front along the grip's +X
    // on the right hand and −X on the left (forward on a hanging arm), the grip point 2 cm in front of its origin.
    const x = new Vector3(0, 0, side === 'r' ? 1 : -1);
    const y = new Vector3(0, -1, 0);
    const z = new Vector3(side === 'r' ? 1 : -1, 0, 0);
    const hold = new Matrix4().makeBasis(x, y, z).setPosition(z.clone().multiplyScalar(-MASK_HOLD.front));
    found = { skeleton: mesh.skeleton, index, grip, hold };
  });
  const result = found as HandBinding | null;
  if (result) bySide.set(side, result);
  return result;
}

const nudge = new Matrix4();

/**
 * The world pose of a mask held in a character's hand (false while it is not built or has no skinned hand): it follows
 * the hand bone fully (turning with the wrist). `offset` nudges it in the grip frame.
 */
export function handHoldPose(characterId: Id, side: 'l' | 'r', offset: readonly number[], outP: Vector3, outQ: Quaternion): boolean {
  const root = rootOf(characterId);
  const hand = characterRuntimes.get(characterId)?.boneWorld(`hand_${side}`);
  if (!root || !hand) return false;
  const binding = handBinding(root, hand, side);
  if (!binding) return false;
  hand.updateWorldMatrix(true, false);
  const inverse = binding.skeleton.boneInverses[binding.index] as Matrix4;
  // hand world × inverse bind × grip × nudge (grip frame) × hold.
  nudge.makeTranslation(offset[0] ?? 0, offset[1] ?? 0, offset[2] ?? 0);
  local.multiplyMatrices(binding.grip, nudge).multiply(binding.hold);
  bindInv.multiplyMatrices(hand.matrixWorld, inverse).multiply(local).decompose(outP, outQ, s);
  return true;
}

/** Follow-up #45: one carry target's world pose (a hand holds it in its grip; else as a hose end's target). */
function carryTarget(target: HoseTarget, maskId: Id, scene: SceneDoc, outP: Vector3, outQ: Quaternion): boolean {
  if (target.type === 'bone' && (target.bone === 'hand_l' || target.bone === 'hand_r')
    && handHoldPose(target.characterId, target.bone === 'hand_l' ? 'l' : 'r', target.offset, outP, outQ)) return true;
  return targetPose(target, maskId, scene, outP, outQ);
}

/** Follow-up #45: where a carried mask is at a sampled carry key state (blending from the previous target). */
export function carryPose(sample: EndSample, maskId: Id, scene: SceneDoc, outP: Vector3, outQ: Quaternion): boolean {
  if (!carryTarget(sample.target, maskId, scene, outP, outQ)) return false;
  if (sample.from && sample.blend < 1 && carryTarget(sample.from, maskId, scene, fromP, fromQ)) {
    outP.lerpVectors(fromP, outP, sample.blend);
    outQ.slerpQuaternions(fromQ, outQ, sample.blend);
  }
  return true;
}

/** Writes a pose (and scale) into a root object. */
export function placeRoot(root: Object3D, position: Vector3, quaternion: Quaternion, scale?: Vector3): void {
  root.position.copy(position);
  root.quaternion.copy(quaternion);
  if (scale) root.scale.copy(scale);
  root.updateMatrixWorld(true);
}
