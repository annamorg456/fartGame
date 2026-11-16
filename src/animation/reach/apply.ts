// Runtime reach for hand contacts (follow-up #44, SPEC §48). Reach keys are solved when a clip is built, on its own
// trunk and the default body; played as an upper layer over another base (an upright mocap chest, a seat, a kneel) or
// on a morphed body, a hand meant to touch the face or the body drifts by centimetres (into the face, in front of it,
// into the hip). Each frame after the pose (clips, polish, life, look-at, talk nods and gaze), before the Fit: for every
// hand whose playing clips carry a contact track (track.ts), the landmark is found on the live skeleton and body
// (landmarks.ts, the same definitions cliplib reaches with) and the palm's authored spot relative to it is the goal.
// A palm settled in its clip (near where the clip's arm puts it: its shoulder offset on the live chest) goes to the
// goal; one still on its way (a block blending in, an inertial transition, a dip) only takes the drift (the goal against
// where the clip's arm puts it), so transitions keep their paths (sources.ts REACH_SETTLE). A face landmark turned from
// its authored turn against the chest (a head the look-at swung round) keeps the contact: the settled hand turns with the
// face (at most HAND_SPIN) and goes to the turned goal, let go only past FACE_TURN_FADE; a body landmark turned far lets
// the hand go (TURN_FADE). The arm takes a hinge-aware two-bone correction (the elbow keeps its bend
// plane, a nearly straight one bends to the side its hinge flexes to, the hand follows the forearm), weighted by the
// track weight × the clip's share of that arm, only past a small error (REACH_DEAD), clamped to the arm's reach. On
// the clip's own base and body nothing moves. three.js only, no React.
import { Matrix4, type Object3D, Quaternion, type Skeleton, type SkinnedMesh, Vector3 } from 'three';
import { type BodyParams, DEFAULT_BODY, type Sex } from '../../character/body/params.ts';
import { proxyRadii } from '../../interaction/contacts/proxies.ts';
import { restHinge } from '../../interaction/ik/hinge.ts';
import { applyTwoBone, rotateWorld, type Vec3 } from '../../interaction/ik/twoBone.ts';
import { clearOtherArm, type HandSide, type LandmarkBody, palmPoint, type PosedBones, restPalmNormal } from './landmarks.ts';
import {
  type ArmSource, type Contribution, correctionWeight, faceTurnFade, followsOtherHand, HAND_SPIN, settled, sideContributions, totalWeight, turnFade,
} from './sources.ts';
import { handTargets, type HandTargets } from './targets.ts';

export { handTargets, type HandTargets } from './targets.ts';

/** What the runtime reach reads of a character runtime (CharacterRuntime and the audit's NodeCharacter). */
export interface ReachHost {
  readonly root: Object3D;
  readonly sex: Sex;
  /** The built-in rig (bind skeleton in character axes); imported humanoids get no runtime reach. */
  readonly limbRig: boolean;
  boneWorld(name: string): Object3D | undefined;
  /** The clips posing the arms this frame (PoseController.armSources); absent or empty: nothing to do. */
  readonly armSources?: readonly ArmSource[];
}

/** A corrected arm stops at this share of its length (as cliplib's reach and the Fit's arms). */
export const REACH_MAX = 0.98;
const SIDES: readonly HandSide[] = ['l', 'r'];

/**
 * Per hand: the contact error (m) before and after, the drift (the goal against where the clip's arm puts the palm),
 * how settled the palm was, the tracks' weight and the weight the arm was corrected by.
 */
export interface SideReport {
  error: number;
  residual: number;
  drift: number;
  settle: number;
  /** How far the landmarks' frames turned against the chest from their authored turn (rad). */
  turn: number;
  share: number;
  weight: number;
  clips: string[];
}
export type ReachReport = Partial<Record<HandSide, SideReport>>;

/** The last report per runtime root (dev panels and the pose audit read it). */
export const reachReports = new WeakMap<Object3D, ReachReport>();

interface Rig {
  /** The skeleton's top bone (its world matrices are refreshed once per frame from there). */
  top: Object3D;
  rest: Map<string, Quaternion>;
  palm: Record<HandSide, Vector3>;
  hinge: Record<HandSide, Vector3 | null>;
}

const rigs = new WeakMap<Object3D, Rig | null>();

/** The bind data of a runtime's skeleton (rest rotations and positions in character axes), cached per root. */
function rigOf(host: ReachHost): Rig | null {
  if (rigs.has(host.root)) return rigs.get(host.root) ?? null;
  const hand = host.boneWorld('hand_l');
  let skeleton: Skeleton | null = null;
  host.root.traverse((o) => {
    const mesh = o as SkinnedMesh;
    if (!skeleton && mesh.isSkinnedMesh && mesh.skeleton?.bones.includes(hand as never)) skeleton = mesh.skeleton;
  });
  const found = skeleton as Skeleton | null;
  let rig: Rig | null = null;
  if (found && hand) {
    const rest = new Map<string, Quaternion>();
    const at = new Map<string, Vector3>();
    const m = new Matrix4();
    found.bones.forEach((bone, i) => {
      const inverse = found.boneInverses[i];
      if (!inverse) return;
      const p = new Vector3();
      const q = new Quaternion();
      m.copy(inverse).invert().decompose(p, q, new Vector3());
      rest.set(bone.name, q);
      at.set(bone.name, p);
    });
    const hinge = (s: HandSide): Vector3 | null => {
      const [u, l, e] = [`upperarm_${s}`, `lowerarm_${s}`, `hand_${s}`];
      const [ur, lr, a, b, c] = [rest.get(u), rest.get(l), at.get(u), at.get(l), at.get(e)];
      return ur && lr && a && b && c ? restHinge({ upper: ur, lower: lr, a, b, c }) : null;
    };
    let top: Object3D = found.bones[0]!;
    while (top.parent && found.bones.includes(top.parent as never)) top = top.parent;
    rig = { top, rest, palm: { l: restPalmNormal((b) => at.get(b), 'l'), r: restPalmNormal((b) => at.get(b), 'r') }, hinge: { l: hinge('l'), r: hinge('r') } };
  }
  rigs.set(host.root, rig);
  return rig;
}

/** The live skeleton as the landmarks read it (world matrices, refreshed by the caller). */
class LiveBones implements PosedBones {
  private readonly p = new Map<string, Vector3>();
  private readonly q = new Map<string, Quaternion>();
  private readonly s = new Vector3();

  constructor(private readonly host: ReachHost) {}

  /** Forgets the joints read so far (the skeleton moved). */
  clear(): this {
    this.p.clear();
    this.q.clear();
    return this;
  }

  pos(bone: string): Vector3 | undefined {
    let v = this.p.get(bone);
    if (!v) {
      const node = this.host.boneWorld(bone);
      if (!node) return undefined;
      this.p.set(bone, (v = new Vector3().setFromMatrixPosition(node.matrixWorld)));
    }
    return v;
  }

  rot(bone: string): Quaternion | undefined {
    let r = this.q.get(bone);
    if (!r) {
      const node = this.host.boneWorld(bone);
      if (!node) return undefined;
      r = new Quaternion();
      node.matrixWorld.decompose(new Vector3(), r, this.s);
      this.q.set(bone, r);
    }
    return r;
  }
}

const radiiCache = new WeakMap<BodyParams, Map<Sex, Record<string, number>>>();
function radiiOf(body: BodyParams, sex: Sex): Record<string, number> {
  let bySex = radiiCache.get(body);
  if (!bySex) radiiCache.set(body, (bySex = new Map()));
  let radii = bySex.get(sex);
  if (!radii) bySex.set(sex, (radii = proxyRadii(body, sex)));
  return radii;
}

const authoredCache = new Map<string, Record<string, number>>();
/** The proxy radii of the default body at a body's height (what the clips' contacts were authored on). */
function authoredRadii(body: BodyParams, sex: Sex): Record<string, number> {
  const key = `${sex}|${body.height}`;
  let radii = authoredCache.get(key);
  if (!radii) authoredCache.set(key, (radii = proxyRadii({ ...DEFAULT_BODY, height: body.height }, sex)));
  return radii;
}

/** The landmark data of a runtime's body: its proxy radii, bind rotations and palms, and its height scale. */
function landmarkBody(host: ReachHost, rig: Rig, body: BodyParams): LandmarkBody {
  return { sex: host.sex, radii: radiiOf(body, host.sex), restRotations: rig.rest, palm: rig.palm, scale: host.root.getWorldScale(new Vector3()).x };
}

/**
 * The live skeleton and body of a runtime as the landmarks read them, in world space (null for a rig without the
 * built-in bind skeleton). Refreshes the skeleton's world matrices first.
 */
export function liveBody(host: ReachHost, body: BodyParams): { pose: PosedBones; body: LandmarkBody } | null {
  const rig = host.limbRig ? rigOf(host) : null;
  if (!rig) return null;
  rig.top.updateWorldMatrix(true, true);
  return { pose: new LiveBones(host), body: landmarkBody(host, rig, body) };
}

const toVec3 = (v: Vector3): Vec3 => [v.x, v.y, v.z];

/** Below this flexion (deg) the elbow's bend plane is unclear: the solve bends it toward its flexing side (no flip). */
const STRAIGHT = { from: 10, to: 30 };

/**
 * Where the elbow bends toward (world): where it is, so it keeps its bend plane (a reach-keyed arm was built in its hinge
 * plane); on a nearly straight arm, pushed out to the side the hinge flexes it to (never bent backward).
 */
function elbowPole(upper: Object3D, lower: Object3D, hand: Object3D, hinge: Vector3 | null): Vec3 {
  const a = new Vector3().setFromMatrixPosition(upper.matrixWorld);
  const b = new Vector3().setFromMatrixPosition(lower.matrixWorld);
  const c = new Vector3().setFromMatrixPosition(hand.matrixWorld);
  const u = b.clone().sub(a);
  const flex = (u.angleTo(c.clone().sub(b)) * 180) / Math.PI;
  const straight = 1 - Math.min(1, Math.max(0, (flex - STRAIGHT.from) / (STRAIGHT.to - STRAIGHT.from)));
  if (!hinge || straight <= 0) return toVec3(b);
  // A positive turn about the hinge flexes u toward the forearm, which puts the elbow off the shoulder-wrist line on -(h x u).
  const h = hinge.clone().applyQuaternion(upper.getWorldQuaternion(new Quaternion()));
  const out = new Vector3().crossVectors(h, u).normalize().multiplyScalar(-u.length() * straight * straight * (3 - 2 * straight));
  return toVec3(b.add(out));
}

/** The largest humeral twist (rad) the hinge restore takes; flexion (deg) over which it fades in (the plane is unclear below). */
const HINGE_TWIST = Math.PI / 6;
const HINGE_FLEX = { from: 8, to: 25 };

/**
 * The elbow against its hinge: the turn (rad) of the upper arm about itself that would put the hinge on the bend normal,
 * and how sure that is (0 on a straight arm). Null without a hinge.
 */
function hingeOffset(upper: Object3D, lower: Object3D, hand: Object3D, hinge: Vector3 | null): { turn: number; sure: number } | null {
  if (!hinge) return null;
  const a = new Vector3().setFromMatrixPosition(upper.matrixWorld);
  const b = new Vector3().setFromMatrixPosition(lower.matrixWorld);
  const u = b.clone().sub(a).normalize();
  const f = new Vector3().setFromMatrixPosition(hand.matrixWorld).sub(b).normalize();
  const flex = (u.angleTo(f) * 180) / Math.PI;
  const k = Math.min(1, Math.max(0, (flex - HINGE_FLEX.from) / (HINGE_FLEX.to - HINGE_FLEX.from)));
  const want = new Vector3().crossVectors(u, f).normalize();
  const h = hinge.clone().applyQuaternion(upper.getWorldQuaternion(new Quaternion()));
  h.addScaledVector(u, -h.dot(u));
  if (h.lengthSq() < 1e-10 || want.lengthSq() < 0.5) return { turn: 0, sure: 0 };
  h.normalize();
  return { turn: Math.atan2(new Vector3().crossVectors(h, want).dot(u), h.dot(want)), sure: k * k * (3 - 2 * k) };
}

/**
 * Moves the palm of one arm by `fix` (world, m): a two-bone solve by `weight` toward the wrist moved by the full error
 * (the elbow keeps its bend plane, elbowPole), the upper arm turned about itself so the elbow keeps the relation to its
 * hinge it had (in its plane for a reach-keyed arm; a blend keeps its own), then up to two plain steps that bring the
 * palm (which turns with the hand) onto its weighted goal. The arm is never pulled in to REACH_MAX when it is already
 * straighter than that.
 */
function correctArm(host: ReachHost, rig: Rig, body: LandmarkBody, side: HandSide, fix: Vector3, weight: number): void {
  const upper = host.boneWorld(`upperarm_${side}`);
  const lower = host.boneWorld(`lowerarm_${side}`);
  const hand = host.boneWorld(`hand_${side}`);
  if (!upper || !lower || !hand) return;
  const at = (o: Object3D): Vector3 => new Vector3().setFromMatrixPosition(o.matrixWorld);
  const live = new LiveBones(host);
  const palm = (): Vector3 => palmPoint(body, live.clear(), side);
  const reach = at(hand).distanceTo(at(upper)) / (at(lower).distanceTo(at(upper)) + at(hand).distanceTo(at(lower)));
  const maxReach = Math.max(REACH_MAX, reach);
  const goal = palm().addScaledVector(fix, weight);
  const pole = elbowPole(upper, lower, hand, rig.hinge[side]);
  const before = hingeOffset(upper, lower, hand, rig.hinge[side]);
  applyTwoBone(upper, lower, hand, toVec3(at(hand).add(fix)), weight, { pole, keepEnd: 'local', maxReach });
  const after = hingeOffset(upper, lower, hand, rig.hinge[side]);
  if (before && after) {
    let turn = after.turn - before.turn;
    turn -= 2 * Math.PI * Math.round(turn / (2 * Math.PI));
    turn = Math.max(-HINGE_TWIST, Math.min(HINGE_TWIST, turn)) * before.sure * after.sure;
    if (Math.abs(turn) > 1e-5) {
      // Turn the upper arm about itself, then point the forearm back where it was (the wrist stays).
      const u = at(lower).sub(at(upper)).normalize();
      const f = at(hand).sub(at(lower)).normalize();
      rotateWorld(upper, new Quaternion().setFromAxisAngle(u, turn));
      rotateWorld(lower, new Quaternion().setFromUnitVectors(at(hand).sub(at(lower)).normalize(), f));
    }
  }
  for (let i = 0; i < 2; i++) {
    const left = goal.clone().sub(palm());
    if (left.lengthSq() < 1e-6) break;
    applyTwoBone(upper, lower, hand, toVec3(at(hand).add(left)), 1, { keepEnd: 'local', maxReach });
  }
}

/** How settled the palm is in the contributions' clips (sources.ts settled, each by its own arm point; weighted mean). */
function partsSettle(parts: HandTargets['parts'], palm: Vector3, scale: number): number {
  let sum = 0;
  let total = 0;
  for (const p of parts) {
    sum += settled(p.arm.distanceTo(palm), scale) * p.weight;
    total += p.weight;
  }
  return total > 0 ? sum / total : 0;
}

/**
 * The palm's move (world, m): per contribution its goal against the palm when the palm is settled in that clip, the
 * drift (its goal against its arm point) while on its way, weighted by the contributions' weights.
 */
function partsFix(parts: HandTargets['parts'], palm: Vector3, scale: number): Vector3 {
  const fix = new Vector3();
  let total = 0;
  for (const p of parts) {
    const s = settled(p.arm.distanceTo(palm), scale);
    fix.addScaledVector(p.goal.clone().sub(palm), s * p.weight).addScaledVector(p.goal.clone().sub(p.arm), (1 - s) * p.weight);
    total += p.weight;
  }
  return total > 0 ? fix.divideScalar(total) : fix;
}

/**
 * The runtime reach of one character for this frame (see the header); `body` its body sliders. Returns what it did
 * (null: no hand of a playing clip carries a contact track now). Call after the runtime's update, before the Fit.
 */
export function applyHandReach(host: ReachHost, body: BodyParams): ReachReport | null {
  reachReports.delete(host.root);
  const sources = host.armSources;
  if (!host.limbRig || !sources?.length) return null;
  const wanted: Record<HandSide, Contribution[]> = { l: sideContributions(sources, host.sex, 'l'), r: sideContributions(sources, host.sex, 'r') };
  if (!wanted.l.length && !wanted.r.length) return null;
  const rig = rigOf(host);
  if (!rig) return null;
  rig.top.updateWorldMatrix(true, true);
  const lb = landmarkBody(host, rig, body);
  const scale = lb.scale ?? 1;
  const order = followsOtherHand(wanted.l, 'l') ? ['r', 'l'] as const : SIDES;
  const report: ReachReport = {};
  for (const side of order) {
    const contributions = wanted[side];
    if (!contributions.length) continue;
    const pose = new LiveBones(host);
    const targets = handTargets(lb, pose, side, contributions);
    if (!targets) continue;
    const { arm, turn, face, spin } = targets;
    const authored = authoredRadii(body, host.sex);
    const goal = clearOtherArm(targets.goal, pose, lb.radii, authored, side);
    for (const p of targets.parts) clearOtherArm(p.goal, pose, lb.radii, authored, side);
    let palm = palmPoint(lb, pose, side);
    const error = goal.distanceTo(palm);
    // Settled in its clip: to the contact goal; on its way: the drift only (the goal against where the clip's arm puts
    // it). Each contribution by its own arm point (partsFix).
    const settle = partsSettle(targets.parts, palm, scale);
    const share = totalWeight(contributions);
    // A body landmark turned far from its authored turn lets the hand go. A face the look-at swung round keeps its
    // contact: the settled hand turns with it (at most HAND_SPIN), so the palm meets the turned face as authored, and
    // goes to the turned goal (let go, the hand stayed where the face had been: cover-nose and cough hands 4-6 cm deep).
    const fade = turnFade(turn) * faceTurnFade(face);
    const spinAngle = Math.min(spin.length(), HAND_SPIN) * share * settle * fade;
    const hand = host.boneWorld(`hand_${side}`);
    if (hand && spinAngle > 1e-4) {
      rotateWorld(hand, new Quaternion().setFromAxisAngle(spin.clone().normalize(), spinAngle));
      palm = palmPoint(lb, pose.clear(), side);
    }
    const fix = partsFix(targets.parts, palm, scale);
    const weight = correctionWeight(fix.length(), share, scale) * fade;
    if (weight > 1e-3) correctArm(host, rig, lb, side, fix, weight);
    report[side] = {
      error, drift: goal.distanceTo(arm), settle, turn: Math.max(turn, face), residual: goal.distanceTo(palmPoint(lb, pose.clear(), side)), share, weight,
      clips: [...new Set(contributions.map((x) => x.clipId))],
    };
  }
  reachReports.set(host.root, report);
  return report;
}
