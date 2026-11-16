// The feet layer in the live scene (SPEC §43.2, QR2), run by AttachmentSync after a character is posed and placed:
//   - free-standing characters: the foot plan (feetPlan.ts) moves each locked or stepping ankle from where the clip
//     put it to where the plan holds it (world place, heading, the step's lift); the pelvis drops when a target is out
//     of reach and shifts over the standing foot during a step; two-bone IK with the knee turned after the foot;
//   - every standing foot (free characters, and "stand on" attachments: the bed, someone's back) then follows the
//     ground under its heel and ball: lift, pitch and roll (animation/feet/ground.ts).
// Off per character (Properties → Feet and hands → Feet planted) and for imported humanoids. Deterministic: a pure
// function of the document, the clips and the scene geometry at the frame. No React.
import { Quaternion, Vector3 } from 'three';
import type { CharacterRuntime } from '../../character/CharacterBuilder.ts';
import type { Id, SceneDoc } from '../../document/types.ts';
import { FEET, type FootSide } from '../../animation/feet/contacts.ts';
import { footGround, type FootGround, groundOptions, NO_GROUND } from '../../animation/feet/ground.ts';
import { hipDrop, kneePole, MAX_HIP_DROP, stepShift, turnAbout, type Vec3 } from '../../animation/feet/lock.ts';
import { type FootCorrection, footCorrection } from '../../animation/feet/plan.ts';
import { limbsOf } from '../../animation/limbs.ts';
import { windowWeight } from '../../blanket/bedActions.ts';
import { bedStateAt } from '../../blanket/bedOverlay.ts';
import { applyTwoBone, rotateWorld } from '../../interaction/ik/twoBone.ts';
import { rootOf } from '../objects.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';
import { feetOf } from './feetPlan.ts';
import { capsuleTopAt, groundAt, type WorldHit } from './groundRays.ts';

export interface FeetDebug {
  t: number;
  corrections: Record<FootSide, FootCorrection | null>;
  ground: Record<FootSide, FootGround>;
  rise: number;
  drop: number;
  shift: number;
}

export const feetState = {
  /** QA: the layer off for every character. */
  bypass: false,
  last: new Map<Id, FeetDebug>(),
};

const v = new Vector3();
const q = new Quaternion();
const axis = new Vector3();
const UP = new Vector3(0, 1, 0);

const pos = (runtime: CharacterRuntime, bone: string): Vec3 | null => {
  const node = runtime.boneWorld(bone);
  if (!node) return null;
  node.getWorldPosition(v);
  return [v.x, v.y, v.z];
};

interface Leg {
  side: FootSide;
  hip: Vec3;
  knee: Vec3;
  ankle: Vec3;
  ball: Vec3;
  reach: number;
}

function legOf(runtime: CharacterRuntime, side: FootSide): Leg | null {
  const hip = pos(runtime, `thigh_${side}`);
  const knee = pos(runtime, `calf_${side}`);
  const ankle = pos(runtime, `foot_${side}`);
  const ball = pos(runtime, `ball_${side}`);
  if (!hip || !knee || !ankle || !ball) return null;
  const reach = Math.hypot(knee[0] - hip[0], knee[1] - hip[1], knee[2] - hip[2]) + Math.hypot(ankle[0] - knee[0], ankle[1] - knee[1], ankle[2] - knee[2]);
  return { side, hip, knee, ankle, ball, reach };
}

/** A world normal in a foot's frame (left, up, forward) for a heading `yaw`. */
function footNormal(hit: WorldHit | null, yaw: number): { y: number; normal: [number, number, number] } | null {
  if (!hit) return null;
  const [x, y, z] = hit.normal;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  // left = (cos, 0, −sin), forward = (sin, 0, cos)
  return { y: hit.y, normal: [x * c - z * s, y, x * s + z * c] };
}

type GroundSource = (x: number, z: number, fromY: number, depth: number) => WorldHit | null;

/** Applies the feet layer of one character at scene time t (raw = the document, scene = at the playhead). */
export function applyFeet(id: Id, raw: SceneDoc, scene: SceneDoc, t: number): void {
  if (feetState.bypass) return;
  const entity = scene.entities[id];
  if (entity?.kind !== 'character') return;
  const runtime = characterRuntimes.get(id);
  const group = rootOf(id);
  if (!runtime?.limbRig || !group || runtime.height <= 0) return;
  if (!limbsOf(entity).feet) return;
  const s = runtime.height / 1.7;
  const attachment = entity.attachment;
  let ground: GroundSource = groundAt;
  let corrections: Record<FootSide, FootCorrection | null> = { l: null, r: null };
  let weight = 1;
  if (attachment) {
    // Standing on furniture or on someone: ground fit only.
    if (attachment.pose !== 'stand-on') return;
    // Follow-up #44: a bed action's body (stand-on at its get-in anchor) fits the ground only within the action's feet
    // window; lying in bed it would lift the hips.
    const bed = bedStateAt(scene, id, t);
    if (bed) {
      weight = windowWeight(bed.entry.action.adapt.feet, bed.local);
      if (weight <= 1e-3) return;
    }
    if (attachment.target.type === 'character') {
      const base = characterRuntimes.get(attachment.target.id);
      const capsules = base ? base.proxy.capsules() : [];
      ground = (x, z, fromY) => capsuleTopAt(capsules, x, z, fromY);
    }
  } else {
    const feet = feetOf(raw, id, s);
    if (!feet?.feet) return;
    corrections = { l: footCorrection(feet.plan, feet, 'l', t), r: footCorrection(feet.plan, feet, 'r', t) };
    weight = Math.min(1, feet.mode(t).weight);
    if (weight <= 1e-3) return;
  }
  runtime.root.updateMatrixWorld(true);
  group.getWorldPosition(v);
  const baseY = v.y;
  const legs: Partial<Record<FootSide, Leg>> = {};
  for (const side of FEET) legs[side] = legOf(runtime, side) ?? undefined;
  const targets: Partial<Record<FootSide, Vec3>> = {};
  const grounds: Record<FootSide, FootGround> = { l: NO_GROUND, r: NO_GROUND };
  for (const side of FEET) {
    const leg = legs[side];
    if (!leg) continue;
    const c = corrections[side];
    const w = c ? c.weight : 0;
    const dx = c ? c.dx * w : 0;
    const dz = c ? c.dz * w : 0;
    const dyaw = c ? c.dyaw * w : 0;
    const heel: Vec3 = [leg.ankle[0] + dx, leg.ankle[1], leg.ankle[2] + dz];
    const ball = turnAbout([leg.ball[0] + dx, leg.ball[1], leg.ball[2] + dz], heel, dyaw);
    const yaw = Math.atan2(ball[0] - heel[0], ball[2] - heel[2]);
    const footLength = Math.hypot(ball[0] - heel[0], ball[2] - heel[2]);
    const from = baseY + 0.3 * s;
    const depth = 0.45 * s;
    const g = footGround(footNormal(ground(heel[0], heel[2], from, depth), yaw), footNormal(ground(ball[0], ball[2], from, depth), yaw),
      groundOptions(baseY, Math.max(0.05, footLength), s));
    grounds[side] = g;
    const lift = (c ? c.lift * w : 0) + g.lift * weight;
    if (Math.abs(dx) + Math.abs(dz) + Math.abs(lift) + Math.abs(dyaw) + Math.abs(g.pitch) + Math.abs(g.roll) < 1e-4) continue;
    targets[side] = [leg.ankle[0] + dx, leg.ankle[1] + lift, leg.ankle[2] + dz];
  }
  if (!targets.l && !targets.r) {
    feetState.last.delete(id);
    return;
  }
  // Hips: up with ground under both feet (a rug, a step under both), down to reach a far or low foot, and over the
  // standing foot during a step.
  const rise = legs.l && legs.r ? Math.min(grounds.l.lift, grounds.r.lift) * weight : 0;
  const drop = hipDrop(FEET.flatMap((side) => {
    const leg = legs[side];
    const target = targets[side];
    return leg && target ? [{ hip: [leg.hip[0], leg.hip[1] + rise, leg.hip[2]] as Vec3, target, reach: leg.reach, weight: 1 }] : [];
  }), MAX_HIP_DROP * s);
  const shift = stepShift({ l: corrections.l?.stepping ?? 0, r: corrections.r?.stepping ?? 0 }, s);
  const pelvis = runtime.boneWorld('pelvis');
  if (pelvis?.parent && (Math.abs(rise - drop) > 1e-4 || Math.abs(shift) > 1e-4)) {
    group.updateWorldMatrix(true, false);
    const e = group.matrixWorld.elements;
    const left = new Vector3(e[0] ?? 1, e[1] ?? 0, e[2] ?? 0).normalize();
    pelvis.parent.updateWorldMatrix(true, false);
    pelvis.getWorldPosition(v).addScaledVector(UP, rise - drop).addScaledVector(left, shift);
    pelvis.position.copy(pelvis.parent.worldToLocal(v));
    pelvis.updateMatrixWorld(true);
  }
  for (const side of FEET) {
    const target = targets[side];
    const leg = legs[side];
    if (!target || !leg) continue;
    const thigh = runtime.boneWorld(`thigh_${side}`);
    const calf = runtime.boneWorld(`calf_${side}`);
    const foot = runtime.boneWorld(`foot_${side}`);
    if (!thigh || !calf || !foot) continue;
    const c = corrections[side];
    const dyaw = c ? c.dyaw * c.weight : 0;
    const hip = pos(runtime, `thigh_${side}`) ?? leg.hip;
    const knee = pos(runtime, `calf_${side}`) ?? leg.knee;
    applyTwoBone(thigh, calf, foot, target, 1, { pole: kneePole(hip, knee, dyaw) });
    if (Math.abs(dyaw) > 1e-5) rotateWorld(foot, q.setFromAxisAngle(UP, dyaw));
    const g = grounds[side];
    if (Math.abs(g.pitch) > 1e-4 || Math.abs(g.roll) > 1e-4) {
      const ankle = pos(runtime, `foot_${side}`);
      const ball = pos(runtime, `ball_${side}`);
      if (ankle && ball) {
        const fwd = new Vector3(ball[0] - ankle[0], 0, ball[2] - ankle[2]);
        if (fwd.lengthSq() > 1e-8) {
          fwd.normalize();
          const leftAxis = new Vector3().crossVectors(UP, fwd).normalize();
          // Toes up = about +left by −pitch; the left edge up = about +forward by +roll.
          if (Math.abs(g.pitch) > 1e-4) rotateWorld(foot, q.setFromAxisAngle(axis.copy(leftAxis), -g.pitch * weight));
          if (Math.abs(g.roll) > 1e-4) rotateWorld(foot, q.setFromAxisAngle(axis.copy(fwd), g.roll * weight));
        }
      }
    }
  }
  runtime.root.updateMatrixWorld(true);
  feetState.last.set(id, { t, corrections, ground: grounds, rise, drop, shift });
}
