import { Bone, Group, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { restHinge } from './hinge.ts';
import { applyTwoBone, solveTwoBone, type Vec3 } from './twoBone.ts';

const d = (p: Vec3, q: Vec3): number => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
const at = (node: Bone): Vec3 => {
  const v = node.getWorldPosition(new Vector3());
  return [v.x, v.y, v.z];
};

/** Hip at 0.9 m, knee 0.45 m below, ankle 0.43 m below that, foot pointing forward; the root scaled like a body. */
function leg(scale = 1): { root: Group; thigh: Bone; calf: Bone; foot: Bone; ball: Bone } {
  const root = new Group();
  root.scale.setScalar(scale);
  const thigh = new Bone();
  thigh.position.set(0.1, 0.9, 0);
  const calf = new Bone();
  calf.position.set(0, -0.45, 0.01);
  const foot = new Bone();
  foot.position.set(0, -0.43, -0.01);
  const ball = new Bone();
  ball.position.set(0, -0.05, 0.12);
  root.add(thigh);
  thigh.add(calf);
  calf.add(foot);
  foot.add(ball);
  root.updateMatrixWorld(true);
  return { root, thigh, calf, foot, ball };
}

describe('two-bone IK', () => {
  it('keeps both bone lengths and reaches a reachable target', () => {
    const hip: Vec3 = [0, 0.9, 0];
    const knee: Vec3 = [0, 0.5, 0.05];
    const ankle: Vec3 = [0, 0.1, 0];
    const target: Vec3 = [0, 0.25, 0.35];
    const r = solveTwoBone(hip, knee, ankle, target);
    expect(d(hip, r.knee)).toBeCloseTo(d(hip, knee), 6);
    expect(d(r.knee, r.ankle)).toBeCloseTo(d(knee, ankle), 6);
    expect(d(r.ankle, target)).toBeLessThan(1e-6);
    // The knee bends to the side of the hip → target line where the knee pointed (the pole).
    const side = (p: Vec3): number => {
      const dir = [target[0] - hip[0], target[1] - hip[1], target[2] - hip[2]];
      const rel = [p[0] - hip[0], p[1] - hip[1], p[2] - hip[2]];
      return dir[1]! * rel[2]! - dir[2]! * rel[1]!; // x of dir × rel (the chain lies in the YZ plane)
    };
    expect(Math.sign(side(r.knee))).toBe(Math.sign(side(knee)));
  });

  it('clamps an unreachable target to a straight leg toward it', () => {
    const r = solveTwoBone([0, 1, 0], [0, 0.6, 0.01], [0, 0.2, 0], [0, -2, 0]);
    expect(d([0, 1, 0], r.ankle)).toBeCloseTo(0.8, 2);
    expect(r.ankle[1]).toBeLessThan(0.21);
  });

  it('turns a bone chain so the ankle lands on the target and the foot keeps its world rotation', () => {
    for (const scale of [0.9, 1.1]) {
      const { thigh, calf, foot } = leg(scale);
      const before = foot.getWorldQuaternion(new Quaternion());
      const lengths = [d(at(thigh), at(calf)), d(at(calf), at(foot))];
      const target: Vec3 = [0.1 * scale, 0.2 * scale, 0.25 * scale];
      const left = applyTwoBone(thigh, calf, foot, target);
      expect(left).toBeLessThan(1e-4);
      expect(d(at(foot), target)).toBeLessThan(1e-4);
      expect(d(at(thigh), at(calf))).toBeCloseTo(lengths[0]!, 5);
      expect(d(at(calf), at(foot))).toBeCloseTo(lengths[1]!, 5);
      expect(foot.getWorldQuaternion(new Quaternion()).angleTo(before)).toBeLessThan(1e-4);
    }
  });

  it('moves only part of the way at a partial weight and not at all at zero', () => {
    const { thigh, calf, foot } = leg();
    const start = at(foot);
    expect(applyTwoBone(thigh, calf, foot, [0.1, 0.3, 0.2], 0)).toBe(0);
    expect(d(at(foot), start)).toBeLessThan(1e-9);
    applyTwoBone(thigh, calf, foot, [0.1, 0.3, 0.2], 0.5);
    const mid: Vec3 = [(start[0] + 0.1) / 2, (start[1] + 0.3) / 2, (start[2] + 0.2) / 2];
    expect(d(at(foot), mid)).toBeLessThan(1e-4);
  });
});

/**
 * Follow-up #44: an arm whose forearm flexes about its local X (rest elbow bent 40°, the hinge tilted `carry` degrees
 * toward the upper arm like a carrying angle), the hinge from its rest pose.
 */
function arm(carry = 0): { root: Group; upper: Bone; lower: Bone; hand: Bone; hinge: Vector3 } {
  const root = new Group();
  const upper = new Bone();
  upper.position.set(0.2, 1.4, 0);
  upper.quaternion.setFromAxisAngle(new Vector3(0, 0, 1), 0.3);
  const lower = new Bone();
  lower.position.set(0, -0.28, 0);
  lower.quaternion.setFromAxisAngle(new Vector3(0, 0, 1), (carry * Math.PI) / 180)
    .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), (40 * Math.PI) / 180));
  const hand = new Bone();
  hand.position.set(0, -0.25, 0);
  root.add(upper);
  upper.add(lower);
  lower.add(hand);
  root.updateMatrixWorld(true);
  const w = (b: Bone): Quaternion => b.getWorldQuaternion(new Quaternion());
  const p = (b: Bone): Vector3 => b.getWorldPosition(new Vector3());
  const hinge = restHinge({ upper: w(upper), lower: w(lower), a: p(upper), b: p(lower), c: p(hand) })!;
  return { root, upper, lower, hand, hinge };
}

/** Sine of the forearm's angle out of the plane its carried hinge flexes it in, and the signed flexion. */
function hingeReading(upper: Bone, lower: Bone, hand: Bone, hinge: Vector3): { side: number; flex: number } {
  const h = hinge.clone().applyQuaternion(upper.getWorldQuaternion(new Quaternion())).normalize();
  const u = lower.getWorldPosition(new Vector3()).sub(upper.getWorldPosition(new Vector3())).normalize();
  const f = hand.getWorldPosition(new Vector3()).sub(lower.getWorldPosition(new Vector3())).normalize();
  return { side: f.dot(h), flex: new Vector3().crossVectors(u, f).dot(h) };
}

describe('hinge-aware two-bone IK (follow-up #44)', () => {
  it('derives the hinge from the rest bend: local X of the forearm, signed so a positive turn flexes', () => {
    const { hinge } = arm();
    expect(hinge.x).toBeCloseTo(1, 6);
    expect(Math.hypot(hinge.y, hinge.z)).toBeLessThan(1e-6);
  });

  it('bends the elbow toward the pole and only in its hinge plane, landing on the target', () => {
    for (const [pole, carry] of [[[0.6, 1.2, -0.3], 0], [[0.2, 0.9, 0.4], 6], [[-0.1, 1.0, -0.4], -8]] as Array<[Vec3, number]>) {
      const { upper, lower, hand, hinge } = arm(carry);
      const target: Vec3 = [0.35, 1.05, 0.2];
      expect(applyTwoBone(upper, lower, hand, target, 1, { pole, hinge, keepEnd: 'local' })).toBeLessThan(1e-4);
      const r = hingeReading(upper, lower, hand, hinge);
      expect(Math.abs(r.side)).toBeLessThan(1e-3);
      expect(r.flex).toBeGreaterThan(0.1);
      // The elbow lies on the pole's side of the shoulder → target line.
      const a = at(upper);
      const dir = new Vector3(...target).sub(new Vector3(...a)).normalize();
      const off = (p: Vec3): Vector3 => {
        const v = new Vector3(...p).sub(new Vector3(...a));
        return v.sub(dir.clone().multiplyScalar(v.dot(dir)));
      };
      expect(off(at(lower)).dot(off(pole))).toBeGreaterThan(0);
    }
  });

  it('bends sideways without the hinge (the swing alone never twists the upper arm)', () => {
    const { upper, lower, hand, hinge } = arm();
    applyTwoBone(upper, lower, hand, [0.35, 1.05, 0.2], 1, { pole: [0.6, 1.2, -0.3] });
    expect(Math.abs(hingeReading(upper, lower, hand, hinge).side)).toBeGreaterThan(0.2);
  });

  it('stops at maxReach of the chain length and blends from the current pose without a pop', () => {
    const { upper, lower, hand, hinge } = arm();
    const length = d(at(upper), at(lower)) + d(at(lower), at(hand));
    const start = at(hand);
    const q0 = upper.quaternion.clone();
    applyTwoBone(upper, lower, hand, [1.5, 1.4, 0], 0.001, { pole: [0.6, 1.2, -0.3], hinge, maxReach: 0.98 });
    expect(d(at(hand), start)).toBeLessThan(0.002);
    expect(upper.quaternion.angleTo(q0)).toBeLessThan(0.01);
    applyTwoBone(upper, lower, hand, [1.5, 1.4, 0], 1, { pole: [0.6, 1.2, -0.3], hinge, maxReach: 0.98 });
    expect(d(at(upper), at(hand))).toBeCloseTo(0.98 * length, 4);
    expect(hingeReading(upper, lower, hand, hinge).flex).toBeGreaterThan(0.2);
  });
});
