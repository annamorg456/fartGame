// Stack motion in the live scene (SPEC §29.5, §29.7, S3), applied by AttachmentSync to every freshly resolved root,
// bottom to top, before anything above resolves (so the levels above ride it):
//   1. sway: each level turns around its anchor point (the attach space origin) about the anchor frame's X and Z axes
//      by stacking/sway.ts at the playhead (amount keyframed on the base, impulses from joins, leaves and farts);
//   2. tip (S4): during a collapse the lowest falling level turns about its anchor point on the base toward the fall
//      direction (stacking/collapse.ts), the levels above ride it and fold a little more each;
//   3. hop: during a join / leave event the root blends between the event's spot and the seat along a parabola; a
//      fall drops from where it rides to its landing spot.
// Pure functions of the scene time, so scrubbing and rendering give the same motion. No React.
import { Euler, Matrix4, type Object3D, Quaternion, Vector3 } from 'three';
import type { CharacterEntity, Id, SceneDoc } from '../document/types.ts';
import { activeFall, fallAxis, LEVEL_BEND, tipAngle } from '../stacking/collapse.ts';
import { hopPlacement, stackImpulseEvents, stackStateAt } from '../stacking/events.ts';
import { stackLevels, stackMembers, type StackLevel } from '../stacking/solver.ts';
import { clampSway, DEFAULT_SWAY, keyHash, swayAngles, type SwayImpulse, swayImpulses } from '../stacking/sway.ts';
import { attachmentSpaceOf } from './gizmo/attachmentSpace.ts';

const DEG = Math.PI / 180;
const space = new Matrix4();
const pivot = new Vector3();
const axisX = new Vector3();
const axisZ = new Vector3();
const qx = new Quaternion();
const qz = new Quaternion();
const q = new Quaternion();
const spotPos = new Vector3();
const spotQuat = new Quaternion();
const euler = new Euler();
const tipAxis = new Vector3();
const ridingQuat = new Quaternion();

/** Per-frame context: the stack levels of the scene at the playhead and the impulses of every stack. */
export interface StackMotionFrame {
  raw: SceneDoc;
  scene: SceneDoc;
  t: number;
  levels: Map<Id, StackLevel>;
}

let impulseCache: { raw: SceneDoc | null; byBase: Map<Id, SwayImpulse[]> } = { raw: null, byBase: new Map() };

/** The sway impulses of the stack on `base` (cached per document: joins, leaves and farts of everyone ever in it). */
function impulsesOf(raw: SceneDoc, base: Id, seed: number): SwayImpulse[] {
  if (impulseCache.raw !== raw) impulseCache = { raw, byBase: new Map() };
  const key = `${base}:${seed}`;
  let list = impulseCache.byBase.get(key);
  if (!list) {
    const members = stackMembers(raw, base).map((m) => m.id);
    list = swayImpulses(stackImpulseEvents(raw, members.length ? members : [base]), seed);
    impulseCache.byBase.set(key, list);
  }
  return list;
}

export function stackMotionFrame(raw: SceneDoc, scene: SceneDoc, t: number): StackMotionFrame {
  return { raw, scene, t, levels: stackLevels(scene) };
}

/** Sway of a stack level around its anchor (no-op for bases, free characters and amount 0). */
function applySway(frame: StackMotionFrame, entity: CharacterEntity, root: Object3D): void {
  const attachment = entity.attachment;
  if (attachment?.target.type !== 'character') return;
  const level = frame.levels.get(entity.id);
  if (!level || level.level < 1) return;
  const base = frame.scene.entities[level.base];
  const sway = clampSway(base?.kind === 'character' ? base.stackSway ?? DEFAULT_SWAY : DEFAULT_SWAY);
  if (sway.amount <= 0) return;
  const stackSeed = keyHash(level.base);
  const angles = swayAngles(sway, level.level, frame.t, impulsesOf(frame.raw, level.base, sway.seed ^ stackSeed), stackSeed);
  if (angles.pitch === 0 && angles.roll === 0) return;
  const s = attachmentSpaceOf(attachment, entity);
  if (!s) return;
  space.copy(s);
  pivot.setFromMatrixPosition(space);
  axisX.setFromMatrixColumn(space, 0).normalize();
  axisZ.setFromMatrixColumn(space, 2).normalize();
  qx.setFromAxisAngle(axisX, angles.pitch * DEG);
  qz.setFromAxisAngle(axisZ, angles.roll * DEG);
  q.multiplyQuaternions(qx, qz);
  root.position.sub(pivot).applyQuaternion(q).add(pivot);
  root.quaternion.premultiply(q);
}

/**
 * S4 collapse tip: the lowest member of a collapse (the one below is not falling in it) turns about its anchor point
 * by the tip angle; the members above it ride it and bend a little more each (no-op outside a collapse).
 */
function applyTip(frame: StackMotionFrame, entity: CharacterEntity, root: Object3D): void {
  const attachment = entity.attachment;
  if (attachment?.target.type !== 'character') return;
  const fall = activeFall(frame.raw.timeline.tracks[entity.id]?.stackEvents, frame.t);
  if (!fall || fall.collapse.mode !== 'tip') return;
  const below = activeFall(frame.raw.timeline.tracks[attachment.target.id]?.stackEvents, frame.t);
  const lowest = below?.collapse.id !== fall.collapse.id;
  const angle = tipAngle(fall.collapse, frame.t) * (lowest ? 1 : LEVEL_BEND);
  if (angle === 0) return;
  const s = attachmentSpaceOf(attachment, entity);
  if (!s) return;
  pivot.setFromMatrixPosition(s);
  const [ax, ay, az] = fallAxis(fall.collapse.direction);
  q.setFromAxisAngle(tipAxis.set(ax, ay, az), angle * DEG);
  root.position.sub(pivot).applyQuaternion(q).add(pivot);
  root.quaternion.premultiply(q);
}

/** The join / leave hop or a fall: blends the resolved root with the event's spot (no-op outside a hop). */
function applyHop(frame: StackMotionFrame, id: Id, root: Object3D): void {
  const state = stackStateAt(frame.raw.timeline.tracks[id]?.stackEvents, frame.t);
  if (!state?.hop) return;
  const { event, kind, s } = state.hop;
  const { u, rot, lift } = hopPlacement(kind, s, event.height);
  const [x, y, z] = event.spot.position;
  const [rx, ry, rz] = event.spot.rotationDeg;
  spotPos.set(x, y, z);
  spotQuat.setFromEuler(euler.set(rx * DEG, ry * DEG, rz * DEG));
  root.position.lerpVectors(spotPos, root.position, u);
  root.position.y += lift;
  ridingQuat.copy(root.quaternion);
  root.quaternion.slerpQuaternions(spotQuat, ridingQuat, rot);
}

/** Sway, the collapse tip, then the hop (or fall), on a root AttachmentSync just resolved. */
export function applyStackMotion(frame: StackMotionFrame, entity: CharacterEntity, root: Object3D): void {
  applySway(frame, entity, root);
  applyTip(frame, entity, root);
  applyHop(frame, entity.id, root);
}
