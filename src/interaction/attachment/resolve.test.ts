import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { AutoFrame, PlacementValues } from './model.ts';
import {
  attachSpace, effectiveTarget, freezeFrame, offsetFromPivot, pivotWorld, resolveCharacterRoot, rotationFromWorld, scaleOf, unwrapDeg,
} from './resolve.ts';

const DEG = Math.PI / 180;
const zero = (): PlacementValues => ({ offset: [0, 0, 0], rotationDeg: { yaw: 0, pitch: 0, roll: 0 } });
const top = (y: number): AutoFrame => ({ position: [0, y, 0], normal: [0, 1, 0], forward: [0, 0, 1] });
const target = (position: [number, number, number], yawDeg = 0, scale: [number, number, number] = [1, 1, 1]) =>
  new Matrix4().compose(new Vector3(...position), new Quaternion().setFromEuler(new Euler(0, yawDeg * DEG, 0)), new Vector3(...scale));

/** World position of the character's seat point after resolution. */
function seatWorld(root: Matrix4, seat: [number, number, number]): Vector3 {
  return new Vector3(...seat).applyMatrix4(root);
}

function expectVec(v: Vector3, x: number, y: number, z: number): void {
  expect(v.x).toBeCloseTo(x, 5);
  expect(v.y).toBeCloseTo(y, 5);
  expect(v.z).toBeCloseTo(z, 5);
}

describe('attachment resolution (SPEC §33.1)', () => {
  it('puts the seat point on the attach point', () => {
    const seat: [number, number, number] = [0, 0.48, 0.02];
    const root = resolveCharacterRoot({ target: target([1, 0, 2]), frame: top(0.45), placement: zero(), seatPoint: seat });
    expectVec(seatWorld(root, seat), 1, 0.45, 2);
  });

  it('applies the offset in target space (forward follows the rotated target)', () => {
    const seat: [number, number, number] = [0, 0.5, 0];
    const placement = { ...zero(), offset: [0.1, 0.02, 0.3] as [number, number, number] };
    const root = resolveCharacterRoot({ target: target([2, 0, 0], 90), frame: top(0.4), placement, seatPoint: seat });
    // Yaw 90°: target +Z (forward) is world +X, target +X (left) is world -Z.
    expectVec(seatWorld(root, seat), 2 + 0.3, 0.42, -0.1);
  });

  it('turns with yaw/pitch/roll around the seat point', () => {
    const seat: [number, number, number] = [0, 0.5, 0];
    const placement = { ...zero(), rotationDeg: { yaw: 90, pitch: 0, roll: 0 } };
    const root = resolveCharacterRoot({ target: target([0, 0, 0]), frame: top(0.4), placement, seatPoint: seat });
    expectVec(seatWorld(root, seat), 0, 0.4, 0);
    const facing = new Vector3(0, 0, 1).transformDirection(root);
    expectVec(facing, 1, 0, 0);
  });

  it('never scales the character; the attach point stays on the scaled surface', () => {
    const seat: [number, number, number] = [0, 0.5, 0];
    for (const s of [0.25, 1, 3]) {
      const root = resolveCharacterRoot({ target: target([0, 0, 0], 30, [s, s * 2, s]), frame: top(0.4), placement: zero(), seatPoint: seat });
      const k = scaleOf(root);
      expectVec(k, 1, 1, 1);
      expectVec(seatWorld(root, seat), 0, 0.4 * s * 2, 0);
    }
  });

  it('keeps offsets in metres on a scaled target', () => {
    const seat: [number, number, number] = [0, 0, 0];
    const placement = { ...zero(), offset: [0, 0, 1] as [number, number, number] };
    const root = resolveCharacterRoot({ target: target([0, 0, 0], 0, [4, 4, 4]), frame: top(0.5), placement, seatPoint: seat });
    expectVec(seatWorld(root, seat), 0, 2, 1);
  });

  it('resolves against a character bone (rotated, scaled by the height)', () => {
    const bone = new Matrix4().compose(new Vector3(0.5, 0.3, 0), new Quaternion().setFromEuler(new Euler(-90 * DEG, 0, 0)), new Vector3(1.1, 1.1, 1.1));
    const frame: AutoFrame = { position: [0, 0.1, 0], normal: [0, 1, 0], forward: [0, 0, 1], bone: 'spine_02' };
    const seat: [number, number, number] = [0, 0.5, 0];
    const root = resolveCharacterRoot({ target: bone, frame, placement: zero(), seatPoint: seat });
    expectVec(scaleOf(root), 1, 1, 1);
    // Bone-local +Y (scaled 1.1) rotated -90° about X points to world -Z... (0, 0.11, 0) → (0, 0, -0.11).
    expectVec(seatWorld(root, seat), 0.5, 0.3, -0.11);
  });

  it('with followTarget off resolves against the frozen frame', () => {
    const before = target([1, 0, 0], 45);
    const frozen = freezeFrame(before);
    const moved = target([5, 0, 5], 0);
    const seat: [number, number, number] = [0, 0.5, 0];
    const following = resolveCharacterRoot({ target: effectiveTarget({ followTarget: true, frozenFrame: frozen }, moved), frame: top(0.4), placement: zero(), seatPoint: seat });
    const still = resolveCharacterRoot({ target: effectiveTarget({ followTarget: false, frozenFrame: frozen }, moved), frame: top(0.4), placement: zero(), seatPoint: seat });
    expectVec(seatWorld(following, seat), 5, 0.4, 5);
    expectVec(seatWorld(still, seat), 1, 0.4, 0);
  });

  it('converts world gizmo moves back into attachment offsets', () => {
    const space = attachSpace(target([2, 0, 1], 90, [2, 2, 2]), top(0.4));
    const pivot = pivotWorld(space, [0.1, 0.2, 0.3]);
    expect(offsetFromPivot(space, pivot)).toEqual([0.1, 0.2, 0.3]);
    // Moving 1 m along world +X on a target turned 90° is 1 m forward.
    const moved = offsetFromPivot(space, pivot.clone().add(new Vector3(1, 0, 0)));
    expect(moved[2]).toBeCloseTo(1.3, 4);
    expect(moved[0]).toBeCloseTo(0.1, 4);
  });

  it('converts gizmo rotations back without jumping a turn', () => {
    const space = attachSpace(target([0, 0, 0], 30), top(0.4));
    const spaceQ = new Quaternion();
    space.decompose(new Vector3(), spaceQ, new Vector3());
    const world = spaceQ.clone().multiply(new Quaternion().setFromEuler(new Euler(10 * DEG, 20 * DEG, 0, 'YXZ')));
    const r = rotationFromWorld(space, world, { yaw: 370, pitch: 0, roll: 0 });
    expect(r.yaw).toBeCloseTo(380, 2);
    expect(r.pitch).toBeCloseTo(10, 2);
    expect(unwrapDeg(-170, 540)).toBe(550);
  });
});
