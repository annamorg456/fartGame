// Hand targets in the live scene (SPEC §43.2, QR2), run by AttachmentSync after the Fit layer: a resting hand (low and
// near the hip, as QR1's Auto arms judge it) takes what is near: a table edge or top in reach (straight-down rays in
// front of the hand), else it stays where the clip or the Fit layer put it; a keyed rest goes to another character's
// shoulder. Two-bone IK onto the target, the wrist turned so the palm lies on the surface, the fingers draped over it.
// A resting hand that already lies on something (an armrest, a thigh: Fit) only gets the wrist and the fingers.
// Follow-up #44: a lying body's hands rest by the body's own frame (its chest is no higher than its hands), lie on the
// surface or on its belly, and never reach for tables; a hand an upper clip performs is the clip's (applyFit.upperArms).
// Skipped for a hand holding a prop (the clip's or the Pose tab's hand prop) and for imported humanoids; off per
// character (Feet and hands → Hands rest on surfaces). Follow-up #45 (SPEC §49.3): a keyed rest on a part of another
// body (bodyRest.ts) also takes a hand that holds something (a lipstick to the lips); grips count only while held at t.
// No React.
import { Quaternion, Vector3 } from 'three';
import type { CharacterRuntime } from '../../character/CharacterBuilder.ts';
import type { Id, SceneDoc } from '../../document/types.ts';
import { POSE_SHAPES } from '../../animation/hands/fingers.ts';
import { windowWeight } from '../../blanket/bedActions.ts';
import { bedStateAt } from '../../blanket/bedOverlay.ts';
import { chooseHandTarget, type HandCandidate, type HandSide, restAt, shoulderPoint, TABLE_REACH_FRACTION, type Vec3 } from '../../animation/hands/targets.ts';
import { limbsOf } from '../../animation/limbs.ts';
import { applyTwoBone, rotateWorld } from '../../interaction/ik/twoBone.ts';
import { capsuleTopAt, groundAt, type WorldHit } from '../feet/groundRays.ts';
import { lyingRestingWeight } from '../../interaction/fit/arms.ts';
import { upperArms } from '../fit/applyFit.ts';
import { holdingHand, restingWeight } from '../fit/fitContext.ts';
import { ARM_FOLD, ARM_REACH, limbHinge } from '../fit/fitRig.ts';
import { rootOf } from '../objects.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';
import { feetOf } from '../feet/feetPlan.ts';
import { heldGrips } from './handFrame.ts';
import { reachBodyPart, restsOnPart } from './bodyRest.ts';
import { palmNormal } from './palmFrame.ts';
import { lyingOf, ownBelly, type OwnThigh, ownThighs, ownTopAt, thighTopAt } from './ownSurfaces.ts';
import type { ThighPoint } from '../../interaction/fit/thighSurface.ts';

export const handsState = {
  bypass: false,
  last: new Map<Id, Record<HandSide, { kind: string; weight: number } | null>>(),
};

const v = new Vector3();
const SIDES: readonly HandSide[] = ['l', 'r'];
/** The wrist sits this far above the surface (the palm's thickness, × scale). */
const PALM = 0.028;
/** A hand sunk at most this far into its own thigh or belly (x scale) is lifted out; deeper, it is elsewhere. */
const THIGH_SINK = 0.08;
/** How much of the way the wrist turns onto the surface. */
const WRIST_ALIGN = 0.85;
const MAX_WRIST = (70 * Math.PI) / 180;
/** The most the aligned hand bends off the forearm (a wrist's flexion or extension range). */
const MAX_BEND = (65 * Math.PI) / 180;
const LYING = new Set(['lay-back', 'lay-front', 'lay-side']);
/** Own capsules a lying hand may rest on (beside the thighs: the belly and the chest). */
const LYING_REST = /^(thigh_[lr]|belly|spine|chest|pelvis)$/;

const pos = (runtime: CharacterRuntime, bone: string): Vec3 | null => {
  const node = runtime.boneWorld(bone);
  if (!node) return null;
  node.getWorldPosition(v);
  return [v.x, v.y, v.z];
};
const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Fingers whose last joints bound a resting hand's contact plane. */
const FINGERS = ['index', 'middle', 'ring', 'pinky'] as const;

/**
 * The resting plane's outward normal of a hand (world): through the wrist and the knuckle line, tilted past the
 * fingers' last joints (palmFrame.ts; the fingers already in their draped shape), or null when a joint is missing.
 */
function palmOf(runtime: CharacterRuntime, side: HandSide): Vec3 | null {
  const wrist = pos(runtime, `hand_${side}`);
  const middle = pos(runtime, `middle_01_${side}`);
  const index = pos(runtime, `index_01_${side}`);
  const pinky = pos(runtime, `pinky_01_${side}`);
  const tips = FINGERS.map((f) => pos(runtime, `${f}_03_${side}`)).filter((p): p is Vec3 => p !== null);
  return wrist && middle && index && pinky ? palmNormal(side, { wrist, middle, index, pinky }, tips) : null;
}

/** Turns the hand so its palm faces down onto a surface of normal `n` (world), by weight w. */
function alignWrist(runtime: CharacterRuntime, side: HandSide, n: Vec3, w: number): void {
  const hand = runtime.boneWorld(`hand_${side}`);
  if (!hand || w <= 1e-3) return;
  const normal = palmOf(runtime, side);
  if (!normal) return;
  const palm = new Vector3(...normal);
  const want = new Vector3(-n[0], -n[1], -n[2]).normalize();
  const full = new Quaternion().setFromUnitVectors(palm, want);
  const angle = 2 * Math.acos(Math.min(1, Math.abs(full.w)));
  const limit = angle > MAX_WRIST ? MAX_WRIST / angle : 1;
  let f = Math.min(1, w * WRIST_ALIGN * limit);
  // Follow-up #44: never past the wrist's own range (a palm laid flat on a low table from a hanging forearm bent the
  // wrist back 98°): the turn shrinks until the hand bends at most MAX_BEND off the forearm, or no more than it did.
  const elbow = pos(runtime, `lowerarm_${side}`);
  const wrist = pos(runtime, `hand_${side}`);
  const knuckle = pos(runtime, `middle_01_${side}`);
  if (elbow && wrist && knuckle) {
    const forearm = new Vector3(wrist[0] - elbow[0], wrist[1] - elbow[1], wrist[2] - elbow[2]).normalize();
    const along = new Vector3(knuckle[0] - wrist[0], knuckle[1] - wrist[1], knuckle[2] - wrist[2]).normalize();
    const allowed = Math.max(MAX_BEND, forearm.angleTo(along));
    const turn = new Quaternion();
    for (let i = 0; i < 8 && f > 1e-3 && forearm.angleTo(along.clone().applyQuaternion(turn.identity().slerp(full, f))) > allowed; i++) f *= 0.75;
  }
  rotateWorld(hand, new Quaternion().slerp(full, f));
}

/**
 * A table top in front of a resting hand: straight-down rays at the hand and 12 / 24 cm ahead of it. Follow-up #44: a
 * surface under the character's own thighs (the seat cushion it sits on) is no table: the IK took a lap hand down
 * through the thigh onto it (6-10 cm deep on seated bodies).
 */
function tableCandidate(wrist: Vec3, forward: Vec3, lo: number, hi: number, s: number, thighs: readonly OwnThigh[]): HandCandidate | null {
  for (const k of [0, 0.12, 0.24]) {
    const x = wrist[0] + forward[0] * k * s;
    const z = wrist[2] + forward[2] * k * s;
    const hit = groundAt(x, z, hi + 0.05, hi - lo + 0.1);
    if (!hit || hit.y < lo || hit.y > hi || hit.normal[1] < 0.85 || hit.y < 0.05) continue;
    const thigh = thighs.length ? thighTopAt(thighs, s, x, z) : null;
    if (thigh && thigh.y > hit.y) continue;
    return { kind: 'table', point: [x, hit.y + PALM * s, z], normal: hit.normal };
  }
  return null;
}

/** A free body's hand takes a table fully within `from` of it (× scale) and not at all from `to` (its maxMove) on. */
const TABLE_MOVE = { from: 0.12, to: 0.3 };
/** The last share of the arm's reach over which a table fades out (its acceptance limit is the full reach). */
const TABLE_REACH_FADE = 0.9;

const smoothstep = (a: number, b: number, x: number): number => {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
};

/**
 * Follow-up #44: the share of a table target, faded out toward the limits it is accepted within (the arm's reach and,
 * for a free body, the most it moves), so a table that comes and goes as the body moves no longer snaps the hand on and
 * off it (a kneeling hand jumped 25 cm onto a coffee table for 0.15 s). Stateless, as renders need.
 */
function tableFade(point: Vec3, wrist: Vec3, shoulder: Vec3, reach: number, s: number, free: boolean): number {
  const inReach = 1 - smoothstep(TABLE_REACH_FADE * TABLE_REACH_FRACTION, TABLE_REACH_FRACTION, dist(shoulder, point) / Math.max(reach, 1e-6));
  return inReach * (free ? 1 - smoothstep(TABLE_MOVE.from * s, TABLE_MOVE.to * s, dist(wrist, point)) : 1);
}

/** Past this far along a thigh (0 hip … 1 knee) a resting hand cups the knee: it keeps the clip's turn and fingers. */
const KNEE_CUP = 0.85;
/** A hand an upper clip performs is lifted out of its thigh only from this far along it (0 hip … 1 knee). */
const PERFORMED_LAP = 0.3;
/** A finger's last joint lies about this far (x scale) above the surface its pad touches. */
const FINGER_PAD = 0.01;

/**
 * How far (m, up) a hand must rise so that neither its wrist (PALM over the surface) nor a finger's last joint
 * (FINGER_PAD over it) is under its own body's top (`top`: thighs or belly): 0 when it is clear. Over a knee end
 * (`knee`: KNEE_CUP) the fingers wrap down the front of the knee and the wrist only has to clear the top itself.
 */
function sunkInto(runtime: CharacterRuntime, side: HandSide, top: (x: number, z: number) => ThighPoint | null, knee: boolean, s: number, wrist: Vec3, under: ThighPoint): number {
  const cups = (p: ThighPoint): boolean => knee && p.k > KNEE_CUP;
  let need = under.y + (cups(under) ? 0 : PALM * s) - wrist[1];
  for (const f of ['thumb', 'index', 'middle', 'ring', 'pinky'] as const) {
    const p = pos(runtime, `${f}_03_${side}`);
    const at = p ? top(p[0], p[2]) : null;
    if (p && at && !cups(at)) need = Math.max(need, at.y + FINGER_PAD * s - p[1]);
  }
  return Math.max(0, Math.min(THIGH_SINK * s, need));
}

/** Applies the hand targets of one character at scene time t (raw = the document, scene = at the playhead). */
export function applyHands(id: Id, raw: SceneDoc, scene: SceneDoc, t: number): void {
  if (handsState.bypass) return;
  const entity = scene.entities[id];
  if (entity?.kind !== 'character') return;
  const runtime = characterRuntimes.get(id);
  const group = rootOf(id);
  if (!runtime?.limbRig || !group || runtime.height <= 0) return;
  const limbs = limbsOf(entity);
  if (!limbs.hands) return;
  const s = runtime.height / 1.7;
  // Walking hands swing: they never reach for tables in passing.
  const walking = entity.attachment ? 0 : feetOf(raw, id, s)?.mode(t).walk ?? 0;
  runtime.root.updateMatrixWorld(true);
  const chest = pos(runtime, 'spine_03');
  if (!chest) return;
  group.updateWorldMatrix(true, false);
  const e = group.matrixWorld.elements;
  const forward: Vec3 = [e[8] ?? 0, 0, e[10] ?? 1];
  const fl = Math.hypot(forward[0], forward[2]) || 1;
  forward[0] /= fl;
  forward[2] /= fl;
  const held = heldGrips(raw, id, t);
  const holding = holdingHand(runtime, entity.pose);
  const chosen = entity.pose.handProp;
  const prop = holding ? (chosen !== 'auto' && chosen !== 'none' ? chosen : runtime.clip?.holds?.prop ?? null) : null;
  // Follow-up #44: lying as attached, or as the skeleton lies (a bed clip lays a character down on a standing
  // attachment); on the back, the hands rest on the belly. In a bed action the skeleton only counts inside the action's
  // lying window (its pillow adaptation), the rests faded in with it, and the mattress is never a table: rolling into
  // bed, the hand IK took a pushing hand onto the mattress as a table top and corkscrewed the arm (wrist and humerus
  // twisted 110-180°).
  const attached = entity.attachment?.pose === 'lay-back' ? 'back' : entity.attachment && LYING.has(entity.attachment.pose) ? 'down' : null;
  const bed = attached ? null : bedStateAt(scene, id, t);
  const settle = bed ? windowWeight(bed.entry.action.adapt.pillow, bed.local) : 1;
  const lies = attached ?? (settle > 1e-3 ? lyingOf(runtime) : null);
  const lying = lies !== null;
  /** The share of a lying rest (the bed action's lying window; 1 otherwise). */
  const gain = lying && !attached ? settle : 1;
  const pelvis = lying ? pos(runtime, 'pelvis') : null;
  const neckJoint = lying ? pos(runtime, 'neck_01') : null;
  const own = runtime.proxy.capsules().filter((c) => (lying ? LYING_REST.test(c.id) : c.id.startsWith('thigh')));
  // Follow-up #44: the tops of level thighs (seated, kneeling) and of a back-lying belly by their morphed surfaces.
  const thighs = lying ? [] : ownThighs(runtime);
  const belly = lies === 'back' ? ownBelly(runtime) : null;
  const ownTop = (x: number, z: number): ThighPoint | null => ownTopAt(thighs, belly, s, x, z);
  const free = upperArms(scene, id, t, runtime, entity.source.sex).weights;
  /**
   * Two-bone IK of an arm onto a world point by weight (the elbow toward `pole`, in its own plane, never locked); the
   * hand keeps its turn relative to the forearm ('local': sent up onto someone's shoulder, it would otherwise keep a
   * hanging hand's world turn, the wrist bent 90° or more) or its world turn (a table, a small settle).
   */
  const reachTo = (side: HandSide, point: Vec3, weight: number, pole: Vec3, keepEnd: 'local' | 'world'): boolean => {
    const upper = runtime.boneWorld(`upperarm_${side}`);
    const lower = runtime.boneWorld(`lowerarm_${side}`);
    const hand = runtime.boneWorld(`hand_${side}`);
    if (!upper || !lower || !hand) return false;
    const hinge = limbHinge(runtime, [`upperarm_${side}`, `lowerarm_${side}`, `hand_${side}`]);
    applyTwoBone(upper, lower, hand, point, weight, { pole, hinge, minReach: ARM_FOLD, maxReach: ARM_REACH, keepEnd });
    return true;
  };
  const report: Record<HandSide, { kind: string; weight: number } | null> = { l: null, r: null };
  /** Elbow out to the side and a little back. */
  const poleOf = (side: HandSide, elbow: Vec3): Vec3 => {
    const out = side === 'l' ? 1 : -1;
    return [elbow[0] + (e[0] ?? 1) * out * 0.2 * s - forward[0] * 0.1 * s, elbow[1] - 0.05 * s, elbow[2] + (e[2] ?? 0) * out * 0.2 * s - forward[2] * 0.1 * s];
  };
  for (const side of SIDES) {
    const rest = restAt(limbs.rests, side, t);
    const onPart = restsOnPart(rest);
    const busy = held[side] !== null || holding === side;
    if (busy && !onPart) continue;
    const shoulder = pos(runtime, `upperarm_${side}`);
    const elbow = pos(runtime, `lowerarm_${side}`);
    const wrist = pos(runtime, `hand_${side}`);
    const hip = pos(runtime, `thigh_${side}`);
    if (!shoulder || !elbow || !wrist || !hip) continue;
    const reach = dist(shoulder, elbow) + dist(elbow, wrist);
    // Follow-up #45: a keyed rest on a part of another body (out of reach: a free hand rests as usual).
    if (onPart) {
      const w = reachBodyPart({
        runtime, body: entity.body, side, scene, rest, shoulder, reach, prop: holding === side ? prop : null, holding: busy,
        pole: poleOf(side, elbow), reachTo, align: (sd, n, wt) => alignWrist(runtime, sd, n, wt),
      });
      if (w !== null) report[side] = { kind: 'body', weight: w };
      if (w !== null || busy) continue;
    }
    const candidates: HandCandidate[] = [];
    if (!onPart && rest.target && rest.weight > 1e-3) {
      const other = characterRuntimes.get(rest.target.id);
      const theirs = other ? pos(other, `upperarm_${rest.target.side}`) : null;
      const neck = other ? pos(other, 'neck_01') : null;
      const root = rootOf(rest.target.id);
      if (other && theirs && neck && root) {
        root.updateWorldMatrix(true, false);
        const r = root.matrixWorld.elements;
        const back: Vec3 = [-(r[8] ?? 0), 0, -(r[10] ?? 1)];
        candidates.push({ kind: 'shoulder', point: shoulderPoint(theirs, neck, [0, 1, 0], back, other.height / 1.7), normal: [0, 1, 0] });
      }
    }
    // Follow-up #44: a hand an upper clip performs (fists on the thighs, a slap on the floor) keeps the clip's own.
    const resting = (pelvis && neckJoint ? lyingRestingWeight(wrist, pelvis, neckJoint, s) : restingWeight(wrist, chest, hip, s)) * (1 - walking) * free[side] * gain;
    if (resting > 0.05 && !lying && !bed) {
      const lo = entity.attachment ? hip[1] - 0.05 * s : hip[1] - 0.25 * s;
      const table = tableCandidate(wrist, forward, lo, chest[1] - 0.1 * s, s, thighs);
      if (table) candidates.push(table);
    }
    const choice = chooseHandTarget({ side, shoulder, wrist, reach, candidates, ...(entity.attachment ? {} : { maxMove: 0.3 * s }) });
    if (choice) {
      const weight = choice.kind === 'shoulder' ? rest.weight : resting * (choice.kind === 'table' ? tableFade(choice.point, wrist, shoulder, reach, s, !entity.attachment) : 1);
      // Follow-up #44: the elbow bends in its own plane, never locked straight or folded flat (as the Fit's arms).
      if (!reachTo(side, choice.point, weight, poleOf(side, elbow), choice.kind === 'shoulder' ? 'local' : 'world')) continue;
      runtime.applyHandShape(side, POSE_SHAPES.draped, weight);
      alignWrist(runtime, side, choice.normal, weight);
      report[side] = { kind: choice.kind, weight };
      continue;
    }
    // Already on something (an armrest, the lap): turn the palm onto it and drape the fingers. Follow-up #44: a hand
    // over its own body (a level thigh: a lap or a raised knee; lying on the back, the belly) rests there; one sunk into
    // it (a body heavier than the clip's, a life shift or a transition with the Fit faded out, a clip's slap on the
    // thigh) is first lifted out of it, its turn kept, until neither the wrist nor a finger end is under the top. A
    // hand an upper clip performs is only lifted: it keeps the clip's wrist and fingers.
    const ground = groundAt(wrist[0], wrist[2], wrist[1] + 0.02 * s, 0.09 * s);
    const top = ownTop(wrist[0], wrist[2]);
    // Only its level top (not the flanks), and not a hand that lies on the floor or mattress beside the body.
    const onBody = top && top.normal[1] > 0.8 && top.y - wrist[1] < THIGH_SINK * s && wrist[1] - top.y < 0.08 * s
      && (!ground || (top.y > ground.y && wrist[1] - ground.y > (PALM + 0.03) * s)) ? top : null;
    const restOn = onBody ? Math.max(resting, free[side] * (1 - walking) * gain) : resting;
    const below: WorldHit | null = onBody ?? ground ?? (thighs.length ? null : capsuleTopAt(own, wrist[0], wrist[2], wrist[1] + 0.02 * s));
    // A hand over a knee end cups the knee as the clip has it (the top curves away there): only lifted, not laid flat.
    const cupsKnee = onBody !== null && thighs.length > 0 && onBody.k > KNEE_CUP;
    if (restOn > 0.05 && below && wrist[1] - below.y <= 0.08 * s && !cupsKnee) {
      const near = 1 - Math.min(1, Math.max(0, (wrist[1] - below.y - PALM * s) / (0.06 * s)));
      const w = restOn * near;
      if (w > 0.05) {
        runtime.applyHandShape(side, POSE_SHAPES.draped, w);
        alignWrist(runtime, side, below.normal, w);
        report[side] = { kind: onBody ? (thighs.length ? 'thigh' : 'belly') : 'surface', weight: w };
      }
    }
    // The palm turned onto the body first (it raises the fingers); then what is still under its top is lifted out. A
    // performed hand only on the lap proper: by the hip crease a heavy belly overhangs the thigh (a hand holding it).
    const lifts = onBody !== null && (restOn > 0.05 || !thighs.length || onBody.k >= PERFORMED_LAP);
    const sunk = lifts && onBody ? sunkInto(runtime, side, ownTop, thighs.length > 0, s, wrist, onBody) : 0;
    if (sunk > 1e-3 && gain > 1e-3 && reachTo(side, [wrist[0], wrist[1] + sunk, wrist[2]], (1 - walking) * gain, elbow, 'world')) report[side] ??= { kind: 'lift', weight: (1 - walking) * gain };
  }
  runtime.root.updateMatrixWorld(true);
  if (report.l || report.r) handsState.last.set(id, report);
  else handsState.last.delete(id);
}
