// Hands on another body in the live scene (follow-up #45, SPEC §49.3), run by applyHands for a keyed rest that names a
// part (hands/targets.ts HAND_REST_PARTS): she holds his wrists, pins his shoulders, puts lipstick on his lips or a
// brush on his cheek. The part is found on the other character's live posed body (reach/landmarks.ts liveBody, its own
// proxy radii; hands/bodyParts.ts) and the hand's contact (the palm, or a held lipstick's or brush's tip) goes a small
// standoff out along the skin's normal. Two-bone IK onto it like the shoulder rest (the same reach gate), the palm
// turned onto the skin, then a second solve with the hand's turn kept puts the contact exactly where it should be.
// Moving from one part to the next (a dabbing motion) blends the goal over REST_MOVE_S. A hand that holds something
// keeps its grip (the finger layer's); a free one drapes, or wraps a wrist. No React.
import { Vector3 } from 'three';
import type { CharacterRuntime } from '../../character/CharacterBuilder.ts';
import type { BodyParams } from '../../character/body/params.ts';
import { HAND_PROP_TIPS, type HandPropKind } from '../../animation/attach/props.ts';
import { PART_STANDOFF, partGoal, type PartGoal, standoffPoint } from '../../animation/hands/bodyParts.ts';
import { POSE_SHAPES } from '../../animation/hands/fingers.ts';
import { GRIP_SHAPES, NOSE_PINCH } from '../../animation/hands/grips.ts';
import { HOLD_REACH_FRACTION, type HandRestKey, type HandRestPart, type HandSide, REACH_FRACTION, type RestState, type Vec3 } from '../../animation/hands/targets.ts';
import { liveBody } from '../../animation/reach/apply.ts';
import { palmPoint } from '../../animation/reach/landmarks.ts';
import type { SceneDoc } from '../../document/types.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';

type Target = NonNullable<HandRestKey['target']>;

export interface BodyRestInput {
  runtime: CharacterRuntime;
  /** This character's body (its palm on its own proxy radii). */
  body: BodyParams;
  side: HandSide;
  scene: SceneDoc;
  rest: RestState;
  shoulder: Vec3;
  /** Arm reach (upper arm + forearm). */
  reach: number;
  /** The hand prop this hand holds (its tip is the contact), or null. */
  prop: HandPropKind | null;
  /** True while the hand holds anything (a hand prop or a prank prop): it keeps its grip. */
  holding: boolean;
  pole: Vec3;
  reachTo: (side: HandSide, point: Vec3, weight: number, pole: Vec3, keepEnd: 'local' | 'world') => boolean;
  align: (side: HandSide, normal: Vec3, weight: number) => void;
}

/** True when a hand's rest at t goes onto a body part (a keyed part now, or the part it moves on from). */
export const restsOnPart = (rest: RestState): boolean => rest.weight > 1e-3 && rest.target !== null && (rest.target.part !== undefined || rest.from?.part !== undefined);

const v3 = (v: Vector3): Vec3 => [v.x, v.y, v.z];
const at = new Vector3();

/** A keyed target's part (a part-less key is the shoulder it names). */
const partOf = (target: Target): HandRestPart => target.part ?? (target.side === 'l' ? 'shoulder_l' : 'shoulder_r');

/** The part's skin point and normal on the target's live body (null when it is not built or has no rig). */
function goalOf(scene: SceneDoc, target: Target, from: Vector3): { goal: PartGoal; scale: number } | null {
  const other = characterRuntimes.get(target.id);
  const entity = scene.entities[target.id];
  if (!other || entity?.kind !== 'character') return null;
  const live = liveBody(other, entity.body);
  const goal = live ? partGoal(live.body, live.pose, partOf(target), from) : null;
  return goal ? { goal, scale: live?.body.scale ?? 1 } : null;
}

/** The world point the hand touches with: a held prop's tip, else the palm. */
function contactOf(runtime: CharacterRuntime, body: BodyParams, side: HandSide, prop: HandPropKind | null): Vector3 | null {
  const hand = runtime.boneWorld(`hand_${side}`);
  if (!hand) return null;
  hand.updateMatrixWorld(true);
  const tip = prop ? HAND_PROP_TIPS[prop] : null;
  const object = tip !== null ? hand.children.find((c) => c.name === `handprop:${prop}`) : undefined;
  if (object && tip !== null) return object.localToWorld(at.set(0, tip, 0)).clone();
  const live = liveBody(runtime, body);
  return live ? palmPoint(live.body, live.pose, side) : null;
}

/** Follow-up #65: a pinch's contact, between the thumb's and the index finger's tips (a little past their last joints). */
function pinchPoint(runtime: CharacterRuntime, side: HandSide): Vector3 | null {
  const tip = (finger: 'thumb' | 'index'): Vector3 | null => {
    const end = runtime.boneWorld(`${finger}_03_${side}`)?.getWorldPosition(new Vector3());
    const mid = runtime.boneWorld(`${finger}_02_${side}`)?.getWorldPosition(new Vector3());
    return end && mid ? end.clone().addScaledVector(end.clone().sub(mid), 0.9) : null;
  };
  const thumb = tip('thumb');
  const index = tip('index');
  return thumb && index ? thumb.lerp(index, 0.5) : null;
}

/** Follow-up #65: how far out of the nose the pinch's point stays (the finger pads on its sides). */
const PINCH_STANDOFF = 0.004;

/** The face's up on the target's live body (chin to forehead), or null. */
function faceUp(scene: SceneDoc, target: Target, from: Vector3): Vector3 | null {
  const top = goalOf(scene, { ...target, part: 'forehead' }, from);
  const bottom = goalOf(scene, { ...target, part: 'chin' }, from);
  if (!top || !bottom) return null;
  const up = top.goal.point.clone().sub(bottom.goal.point);
  return up.lengthSq() > 1e-8 ? up.normalize() : null;
}

/** Puts a hand on a body part by the rest's weight; the applied weight, or null when nothing was done. */
export function reachBodyPart(o: BodyRestInput): number | null {
  const target = o.rest.target;
  if (!target) return null;
  const shoulder = new Vector3(...o.shoulder);
  const to = goalOf(o.scene, target, shoulder);
  if (!to) return null;
  let goal = to.goal;
  // Moving on from another key: the goal slides from the old part to the new one.
  const from = o.rest.from && o.rest.blend !== undefined && o.rest.blend < 1 ? goalOf(o.scene, o.rest.from, shoulder) : null;
  if (from && o.rest.blend !== undefined) {
    const b = o.rest.blend;
    goal = { point: from.goal.point.clone().lerp(goal.point, b), normal: from.goal.normal.clone().lerp(goal.normal, b).normalize() };
  }
  const part = partOf(target);
  const tip = o.prop !== null && HAND_PROP_TIPS[o.prop] !== null;
  // Follow-up #65 ("the hand when pinching the nose is not realistic"): a free hand pinches a nose with its thumb and
  // index finger: the pinch is shaped first, then that point (not the palm) goes onto the nose.
  const pinch = part === 'nose' && !o.holding && !tip;
  if (pinch) o.runtime.applyHandShape(o.side, NOSE_PINCH, o.rest.weight);
  const contactNow = (): Vector3 | null => (pinch ? pinchPoint(o.runtime, o.side) : contactOf(o.runtime, o.body, o.side, o.prop));
  const contact0 = contactNow();
  const wrist0 = o.runtime.boneWorld(`hand_${o.side}`)?.getWorldPosition(new Vector3());
  if (!contact0 || !wrist0) return null;
  const want = pinch ? goal.point.clone().addScaledVector(goal.normal, PINCH_STANDOFF * to.scale)
    : standoffPoint(goal, tip ? PART_STANDOFF.tip : PART_STANDOFF.palm, to.scale);
  // The reach gate of a keyed rest: where the wrist goes must be within REACH_FRACTION of the arm's reach (a held wrist:
  // the whole reach, HOLD_REACH_FRACTION).
  const wristGoal = want.clone().sub(contact0).add(wrist0);
  const gate = partOf(target).startsWith('hand_') ? HOLD_REACH_FRACTION : REACH_FRACTION;
  if (wristGoal.distanceTo(shoulder) > o.reach * gate) return null;
  const w = o.rest.weight;
  if (!o.reachTo(o.side, v3(wristGoal), w, o.pole, 'local')) return null;
  // The fingers first (the palm plane reads their ends), then the palm onto the skin: a wrist is held (cup), anything
  // else draped on; a pinch (shaped above) turns its palm down along the face instead, the fingers to the nose.
  if (!o.holding && !pinch) o.runtime.applyHandShape(o.side, part.startsWith('hand_') ? GRIP_SHAPES.cup : POSE_SHAPES.draped, w);
  const up = pinch ? faceUp(o.scene, target, shoulder) : null;
  if (!tip) o.align(o.side, v3(up ?? goal.normal), w);
  // The contact where the blend puts it, the hand's turn kept.
  const now = contactNow();
  const wrist = o.runtime.boneWorld(`hand_${o.side}`)?.getWorldPosition(new Vector3());
  if (now && wrist) {
    const delta = contact0.clone().lerp(want, w).sub(now);
    if (delta.length() > 0.002) o.reachTo(o.side, v3(wrist.add(delta)), 1, o.pole, 'world');
  }
  return w;
}
