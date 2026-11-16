// Look-at (SPEC §7.4), applied after the clip, the tweaks and the correctives: the neck and head turn toward a world
// point (a picked point, another character's eyes, the camera), shared 40/60, clamped to ±70° yaw and ±35° pitch
// relative to the chest. Deterministic: a pure function of the target and the current pose, no damping state.
// Follow-up #44: the look aims the head's *neutral* direction (where it would look without the head-layer clips and
// the offsets after the mixer: talk nods, fart and smell head moves, the struggle), so that motion plays on top of the
// look instead of being erased, with the whole turn kept inside the neck's range (±80° yaw, ±55° pitch). A target far
// outside the yaw range (behind the character) releases the head instead of pinning it at the limit; one far below or
// above (someone lying at the feet) keeps the head at the pitch limit.
// `limitHeadYaw` keeps a head inside an enclosure (the head boxes) within a yaw range.
import { type Bone, Quaternion, Vector3 } from 'three';

export const LOOK_YAW_LIMIT = 70;
export const LOOK_PITCH_LIMIT = 35;
export const NECK_SHARE = 0.4;
/** The neck's range relative to the chest: the look plus the head motion on top of it stays inside it. */
export const NECK_YAW_LIMIT = 80;
export const NECK_PITCH_LIMIT = 55;
/** Degrees by which the target lies outside the yaw range where the look starts and ends letting go. */
export const LOOK_RELEASE: readonly [number, number] = [15, 45];
const DEG = Math.PI / 180;

export interface YawPitch {
  /** Degrees, positive = toward the character's left. */
  yaw: number;
  /** Degrees, positive = down. */
  pitch: number;
}

/** Yaw and pitch of a direction in a frame where +Z is forward, +Y up and +X the character's left. */
export function yawPitch(dir: Vector3): YawPitch {
  return { yaw: Math.atan2(dir.x, dir.z) / DEG, pitch: Math.atan2(-dir.y, Math.hypot(dir.x, dir.z)) / DEG };
}

const clampTo = (v: number, limit: number): number => Math.min(limit, Math.max(-limit, v));

export function clampLook(angles: YawPitch): YawPitch {
  return { yaw: clampTo(angles.yaw, LOOK_YAW_LIMIT), pitch: clampTo(angles.pitch, LOOK_PITCH_LIMIT) };
}

export function clampNeck(angles: YawPitch): YawPitch {
  return { yaw: clampTo(angles.yaw, NECK_YAW_LIMIT), pitch: clampTo(angles.pitch, NECK_PITCH_LIMIT) };
}

/** An angle difference wrapped into (−180°, 180°]. */
const wrap = (deg: number): number => deg - 360 * Math.ceil((deg - 180) / 360);

/** Share (0–1) of the look kept for a target `excess` degrees outside the look range (smoothstep release). */
export function lookRelease(excess: number): number {
  const [a, b] = LOOK_RELEASE;
  const u = Math.min(1, Math.max(0, (excess - a) / (b - a)));
  return 1 - u * u * (3 - 2 * u);
}

/**
 * The yaw/pitch change that turns the head from its current forward to the (clamped) target direction, both measured
 * in the chest frame. `chest` maps rest-global axes to world (W_chest · W_chest_rest⁻¹), `head` likewise for the head.
 */
export function lookDelta(chest: Quaternion, head: Quaternion, headPosition: Vector3, target: Vector3): YawPitch | null {
  return lookSolve(chest, head, headPosition, target, null)?.delta ?? null;
}

/**
 * Follow-up #44: the look change with the head motion `current − neutral` (chest frame) kept on top of the target
 * direction, inside the neck range, and the release share of the target (1 = fully looked at).
 */
export function lookSolve(chest: Quaternion, head: Quaternion, headPosition: Vector3, target: Vector3, neutral: YawPitch | null): { delta: YawPitch; release: number } | null {
  const toTarget = target.clone().sub(headPosition);
  if (toTarget.lengthSq() < 1e-6) return null;
  const inverse = chest.clone().invert();
  const raw = yawPitch(toTarget.applyQuaternion(inverse));
  const wanted = clampLook(raw);
  const current = yawPitch(new Vector3(0, 0, 1).applyQuaternion(head).applyQuaternion(inverse));
  const offset = neutral ? { yaw: wrap(current.yaw - neutral.yaw), pitch: current.pitch - neutral.pitch } : { yaw: 0, pitch: 0 };
  const final = neutral ? clampNeck({ yaw: wanted.yaw + offset.yaw, pitch: wanted.pitch + offset.pitch }) : wanted;
  const excess = Math.max(0, Math.abs(raw.yaw) - LOOK_YAW_LIMIT);
  return { delta: { yaw: wrap(final.yaw - current.yaw), pitch: final.pitch - current.pitch }, release: lookRelease(excess) };
}

const tmpQ = new Quaternion();
const tmpParent = new Quaternion();
const tmpWorld = new Quaternion();

/** Rotates a bone by a world-space rotation: local' = local · (W⁻¹ · R · W), W = the bone's world rotation. */
function rotateWorld(bone: Bone, r: Quaternion): void {
  bone.getWorldQuaternion(tmpWorld);
  tmpQ.copy(tmpWorld).invert().multiply(r).multiply(tmpWorld);
  bone.quaternion.multiply(tmpQ).normalize();
  bone.updateMatrixWorld(true);
}

export interface LookRig {
  chest: Bone;
  neck: Bone;
  head: Bone;
  /** Rest world rotations (bind space) of chest and head. */
  chestRest: Quaternion;
  headRest: Quaternion;
}

/** Carried frame of a bone in world space: W_world · W_rest⁻¹ (rest-global axes → world). */
function carriedFrame(bone: Bone, rest: Quaternion, out: Quaternion): Quaternion {
  return bone.getWorldQuaternion(out).multiply(tmpParent.copy(rest).invert());
}

/** Turns neck (40 %) and head (60 %) by a yaw/pitch change around the chest's up and the head's left axis. */
function turnHead(rig: LookRig, delta: YawPitch): void {
  const chest = carriedFrame(rig.chest, rig.chestRest, new Quaternion());
  const up = new Vector3(0, 1, 0).applyQuaternion(chest);
  for (const [bone, share] of [[rig.neck, NECK_SHARE], [rig.head, 1 - NECK_SHARE]] as const) {
    const yaw = new Quaternion().setFromAxisAngle(up, delta.yaw * share * DEG);
    const left = new Vector3(1, 0, 0).applyQuaternion(carriedFrame(rig.head, rig.headRest, new Quaternion()));
    const pitch = new Quaternion().setFromAxisAngle(left, delta.pitch * share * DEG);
    rotateWorld(bone, yaw.multiply(pitch));
  }
}

export interface LookOptions {
  /** The head's neutral direction (chest frame, `neutralLook`): the head motion since then stays on top of the look. */
  neutral?: YawPitch | null;
  /**
   * Follow-up #44: the most the look turns the head (degrees, yaw and pitch each): a hand holding the face (a cover-nose,
   * a cough, a hair fix) keeps the head near where its clip has it, so the hand can stay on the face.
   */
  maxTurn?: number | undefined;
}

/**
 * Turns neck and head toward `target` (world). The rig's world matrices must be current. QR4: `weight` (0–1) turns
 * them part of the way (the speaker look ramps in). Follow-up #44: see the header (`opts.neutral`, the release).
 */
export function applyLookAt(rig: LookRig, target: Vector3, weight = 1, opts: LookOptions = {}): void {
  const chest = carriedFrame(rig.chest, rig.chestRest, new Quaternion());
  const head = carriedFrame(rig.head, rig.headRest, new Quaternion());
  const headPosition = rig.head.getWorldPosition(new Vector3());
  const solved = lookSolve(chest, head, headPosition, target, opts.neutral ?? null);
  const w = Math.min(1, weight) * (solved?.release ?? 0);
  if (!solved || w <= 1e-4) return;
  const cap = Math.max(0, opts.maxTurn ?? Number.POSITIVE_INFINITY);
  const capped = (deg: number): number => Math.max(-cap, Math.min(cap, deg));
  turnHead(rig, { yaw: capped(solved.delta.yaw * w), pitch: capped(solved.delta.pitch * w) });
}

const NEUTRAL_HEAD = new Quaternion();

/**
 * Follow-up #44: the yaw/pitch (chest frame) the head would look at with the head-layer reference deltas taken out of
 * the neck and head (`neckDelta`, `headDelta`: the deltas multiplied onto their local rotations). Needs the chest's
 * world matrix current (it updates its ancestors).
 */
export function neutralLook(rig: LookRig, neckDelta: Quaternion, headDelta: Quaternion): YawPitch {
  rig.chest.updateWorldMatrix(true, false);
  const chestWorld = rig.chest.getWorldQuaternion(new Quaternion());
  const chest = chestWorld.clone().multiply(tmpParent.copy(rig.chestRest).invert());
  // The neck hangs off the chest in this rig (ss-humanoid-v1: neck_01 < spine_03).
  NEUTRAL_HEAD.copy(chestWorld)
    .multiply(rig.neck.quaternion.clone().multiply(neckDelta.clone().invert()))
    .multiply(rig.head.quaternion.clone().multiply(headDelta.clone().invert()))
    .multiply(tmpParent.copy(rig.headRest).invert());
  return yawPitch(new Vector3(0, 0, 1).applyQuaternion(NEUTRAL_HEAD).applyQuaternion(chest.invert()));
}

/** Follow-up #44: turns the head back (about the chest's up axis) when its yaw from the chest exceeds `limit` degrees. */
export function limitHeadYaw(rig: LookRig, limit: number): void {
  rig.head.updateWorldMatrix(true, false);
  const chest = carriedFrame(rig.chest, rig.chestRest, new Quaternion());
  const head = carriedFrame(rig.head, rig.headRest, new Quaternion());
  const { yaw } = yawPitch(new Vector3(0, 0, 1).applyQuaternion(head).applyQuaternion(chest.invert()));
  const over = Math.abs(yaw) - Math.max(0, limit);
  if (over > 1e-3) turnHead(rig, { yaw: -Math.sign(yaw) * over, pitch: 0 });
}
