import { Bone, Group, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  applyLookAt, LOOK_PITCH_LIMIT, LOOK_YAW_LIMIT, lookDelta, lookRelease, lookSolve, limitHeadYaw, type LookRig, NECK_YAW_LIMIT, neutralLook, yawPitch,
} from './lookAt.ts';

const Y = new Vector3(0, 1, 0);
const q = (axis: Vector3, deg: number): Quaternion => new Quaternion().setFromAxisAngle(axis, (deg * Math.PI) / 180);
const identity = new Quaternion();

/** Chest at the origin, neck and head above it, all at rest (identity: rest-global axes = world). */
function rig(): LookRig & { root: Group } {
  const root = new Group();
  const chest = Object.assign(new Bone(), { name: 'spine_03' });
  const neck = Object.assign(new Bone(), { name: 'neck_01' });
  const head = Object.assign(new Bone(), { name: 'head' });
  neck.position.set(0, 0.2, 0);
  head.position.set(0, 0.1, 0);
  root.add(chest);
  chest.add(neck);
  neck.add(head);
  root.updateMatrixWorld(true);
  return { root, chest, neck, head, chestRest: new Quaternion(), headRest: new Quaternion() };
}

const headYaw = (r: LookRig): number => {
  r.head.updateWorldMatrix(true, false);
  return yawPitch(new Vector3(0, 0, 1).applyQuaternion(r.head.getWorldQuaternion(new Quaternion()))).yaw;
};

describe('look-at over head motion (follow-up #44)', () => {
  it('without a neutral direction it solves as before', () => {
    const at = new Vector3(0, 0.3, 0);
    const target = new Vector3(1, 0.3, 1);
    expect(lookSolve(identity, identity, at, target, null)?.delta.yaw).toBeCloseTo(45);
    expect(lookDelta(identity, identity, at, target)?.yaw).toBeCloseTo(45);
  });

  it('keeps the head motion since the neutral direction on top of the look, inside the neck range', () => {
    const at = new Vector3(0, 0.3, 0);
    const turned = q(Y, 30); // a head clip turned the head 30° left of where the base looks
    const neutral = { yaw: 0, pitch: 0 };
    // Target straight ahead: the head keeps its 30° turn (no change), where the plain look would undo it.
    expect(lookSolve(identity, turned, at, new Vector3(0, 0.3, 1), neutral)?.delta.yaw).toBeCloseTo(0);
    expect(lookSolve(identity, turned, at, new Vector3(0, 0.3, 1), null)?.delta.yaw).toBeCloseTo(-30);
    // Target 40° left: 40 + 30 = 70.
    const left40 = new Vector3(Math.sin(0.698), 0.3, Math.cos(0.698));
    expect(lookSolve(identity, turned, at, left40, neutral)?.delta.yaw).toBeCloseTo(40, 0);
    // Target at the look limit: 70 + 30 is clamped to the neck's 80.
    const left70 = new Vector3(Math.sin((70 * Math.PI) / 180), 0.3, Math.cos((70 * Math.PI) / 180));
    expect(lookSolve(identity, turned, at, left70, neutral)?.delta.yaw).toBeCloseTo(NECK_YAW_LIMIT - 30, 0);
  });

  it('lets go of a target far outside the look range instead of pinning the head at the limit', () => {
    expect(lookRelease(0)).toBe(1);
    expect(lookRelease(15)).toBe(1);
    expect(lookRelease(30)).toBeCloseTo(0.5);
    expect(lookRelease(45)).toBe(0);
    const at = new Vector3(0, 0.3, 0);
    const behind = lookSolve(identity, identity, at, new Vector3(0.1, 0.3, -1), null);
    expect(behind?.delta.yaw).toBeCloseTo(LOOK_YAW_LIMIT);
    expect(behind?.release).toBe(0);
    const r = rig();
    applyLookAt(r, new Vector3(0.1, 0.3, -1));
    expect(Math.abs(headYaw(r))).toBeLessThan(1e-3);
    // Far below (someone lying at the feet, 74° down): the head looks down to the pitch limit, no release.
    const below = lookSolve(identity, identity, at, new Vector3(0, 0.3 - 1.4, 0.4), null);
    expect(below?.delta.pitch).toBeCloseTo(LOOK_PITCH_LIMIT);
    expect(below?.release).toBe(1);
  });

  it('measures the neutral direction without the head-layer deltas and turns the head on top of it', () => {
    const r = rig();
    // The base looks straight ahead; a head clip adds 30° of yaw on the head (its reference delta).
    const delta = q(Y, 30);
    r.head.quaternion.copy(delta);
    r.root.updateMatrixWorld(true);
    const neutral = neutralLook(r, new Quaternion(), delta);
    expect(neutral.yaw).toBeCloseTo(0);
    // Look 20° left: the head ends at 50° (20 + the clip's 30), not at 20.
    applyLookAt(r, new Vector3(Math.sin(0.349), 0.3, Math.cos(0.349)), 1, { neutral });
    expect(headYaw(r)).toBeCloseTo(50, 0);
  });

  it('limits the head yaw from the chest (a head inside a box)', () => {
    const r = rig();
    r.neck.quaternion.copy(q(Y, 18));
    r.head.quaternion.copy(q(Y, 27));
    r.root.updateMatrixWorld(true);
    limitHeadYaw(r, 20);
    expect(headYaw(r)).toBeCloseTo(20, 1);
    limitHeadYaw(r, 30); // within the limit: untouched
    expect(headYaw(r)).toBeCloseTo(20, 1);
  });
});
