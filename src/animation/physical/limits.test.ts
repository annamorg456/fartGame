import { describe, expect, it } from 'vitest';
import { COLLIDERS, selfClearances, selfPenetration, solveSelfCollision } from './collide.ts';
import {
  coneReadings, ELBOW_TWIST, hingeBend, HINGES, KNEE_TWIST, limbTwists, prepareLimits, solveLimits,
} from './limits.ts';
import { MASSES, P, POINT_COUNT } from './points.ts';
import { bakeRagdoll, flatSupport, sampleBake } from './ragdoll.ts';

type V = [number, number, number];
const INV = MASSES.map((m) => 1 / m);

/** A standing body facing +Z (X = its left), feet on y = 0 (as in physical.test.ts). */
function standing(): Float64Array {
  const p: V[] = [
    [0, 1.0, 0], [0, 1.35, 0], [0, 1.5, 0], [0, 1.64, 0.02],
    [0.18, 1.42, 0], [0.22, 1.14, -0.01], [0.24, 0.9, 0.02],
    [-0.18, 1.42, 0], [-0.22, 1.14, -0.01], [-0.24, 0.9, 0.02],
    [0.1, 0.95, 0], [0.1, 0.52, 0.02], [0.1, 0.1, 0],
    [-0.1, 0.95, 0], [-0.1, 0.52, 0.02], [-0.1, 0.1, 0],
  ];
  return new Float64Array(p.flat());
}
const get = (x: ArrayLike<number>, i: number): V => [x[i * 3]!, x[i * 3 + 1]!, x[i * 3 + 2]!];
const set = (x: Float64Array, i: number, v: V): void => x.set(v, i * 3);
/** Puts point c at `j + dir · length(c − j)` (dir need not be unit). */
function aim(x: Float64Array, j: number, c: number, dir: V): void {
  const [jx, jy, jz] = get(x, j);
  const [cx, cy, cz] = get(x, c);
  const l = Math.hypot(cx - jx, cy - jy, cz - jz);
  const k = l / Math.hypot(...dir);
  set(x, c, [jx + dir[0] * k, jy + dir[1] * k, jz + dir[2] * k]);
}
const dist = (x: ArrayLike<number>, a: number, b: number): number => Math.hypot(...get(x, b).map((v, i) => v - get(x, a)[i]!));
/** A rigid link a–b of length l: both ends move half the error along the line. */
function link(x: Float64Array, a: number, b: number, l: number): void {
  const d = dist(x, a, b);
  const pa = get(x, a);
  const pb = get(x, b);
  const k = (d - l) / (2 * d);
  set(x, a, pa.map((v, i) => v + (pb[i]! - v) * k) as V);
  set(x, b, pb.map((v, i) => v - (v - pa[i]!) * k) as V);
}
const solve = (x: Float64Array, passes = 200, prev: Float64Array | null = null): void => {
  const state = prepareLimits(standing());
  for (let i = 0; i < passes; i++) solveLimits(x, prev, INV, state, 0.25);
};

describe('ragdoll bend direction (limits.ts)', () => {
  it('reads a natural knee and elbow bend as no twist, a sideways knee as hip rotation', () => {
    const x = standing();
    // Left knee bent 90°: the shin goes back. Left elbow bent 90°: the forearm goes forward.
    aim(x, P.knee_l, P.ankle_l, [0, 0, -1]);
    aim(x, P.elbow_l, P.wrist_l, [0, 0, 1]);
    let [kneeL, , elbowL] = limbTwists(x);
    expect(Math.abs(kneeL![0] - 90)).toBeLessThan(5);
    expect(Math.abs(kneeL![1])).toBeLessThan(5);
    expect(Math.abs(elbowL![1])).toBeLessThan(8);
    // The shin swung inward (toward the right leg) = the thigh rolled out: + (external) for the left leg.
    aim(x, P.knee_l, P.ankle_l, [-1, 0, 0]);
    // The forearm across the belly = the humerus rolled in: + (internal) for the left arm.
    aim(x, P.elbow_l, P.wrist_l, [-1, 0, 0]);
    [kneeL, , elbowL] = limbTwists(x);
    expect(Math.abs(kneeL![1] - 90)).toBeLessThan(5);
    expect(elbowL![1]).toBeGreaterThan(80);
    // Mirrored on the right: the same sign means the same rotation.
    aim(x, P.knee_r, P.ankle_r, [1, 0, 0]);
    expect(Math.abs(limbTwists(x)[1]![1] - 90)).toBeLessThan(5);
    // A straight limb has no bend direction.
    const y = standing();
    const [sx, sy, sz] = get(y, P.shoulder_l);
    const [ex, ey, ez] = get(y, P.elbow_l);
    aim(y, P.elbow_l, P.wrist_l, [ex - sx, ey - sy, ez - sz]);
    expect(Number.isNaN(limbTwists(y)[2]![1])).toBe(true);
  });

  it('turns a sideways knee back into the hip rotation range (lengths kept)', () => {
    const x = standing();
    aim(x, P.knee_l, P.ankle_l, [-1, 0, 0]); // 90° out, the limit is +55°
    const shin = Math.hypot(...get(x, P.ankle_l).map((v, i) => v - get(x, P.knee_l)[i]!));
    solve(x);
    const [bend, twist] = limbTwists(x)[0]!;
    expect(twist).toBeLessThanOrEqual(KNEE_TWIST[1] + 1);
    expect(twist).toBeGreaterThan(KNEE_TWIST[1] - 5);
    expect(Math.abs(bend - 90)).toBeLessThan(5);
    expect(Math.hypot(...get(x, P.ankle_l).map((v, i) => v - get(x, P.knee_l)[i]!))).toBeCloseTo(shin, 6);
  });

  it('turns an elbow bent backward past the humerus range back, and straightens a hyperextended knee', () => {
    const x = standing();
    // Forearm bent 60° backward from the hanging upper arm (behind it): outside the range.
    aim(x, P.elbow_l, P.wrist_l, [0, -0.5, -0.87]);
    expect(limbTwists(x)[2]![1]).toBeGreaterThan(ELBOW_TWIST[1] + 20);
    solve(x);
    const t = limbTwists(x)[2]!;
    expect(t[1] >= ELBOW_TWIST[0] - 1 && t[1] <= ELBOW_TWIST[1] + 1).toBe(true);
    // A nearly straight knee bent 15° the wrong way (the shin forward) is straightened, not rolled round.
    const y = standing();
    aim(y, P.knee_r, P.ankle_r, [0, -0.966, 0.259]);
    expect(Math.abs(limbTwists(y)[1]![1])).toBeGreaterThan(150);
    const before = hingeBend(y, 1);
    const state = prepareLimits(standing());
    const thigh = dist(y, P.hip_r, P.knee_r);
    const shin = dist(y, P.knee_r, P.ankle_r);
    for (let i = 0; i < 40; i++) {
      solveLimits(y, null, INV, state, 0.25);
      // The bake's links: the limb keeps its lengths (the joint then lands on the line).
      link(y, P.hip_r, P.knee_r, thigh);
      link(y, P.knee_r, P.ankle_r, shin);
    }
    expect(hingeBend(y, 1)).toBeLessThan(before - 5);
  });

  it('a limit stops the motion into it without flinging the point', () => {
    const x = standing();
    aim(x, P.knee_l, P.ankle_l, [-1, 0, 0]);
    // Which way the limit moves the ankle (out of the violation).
    const probe = new Float64Array(x);
    solve(probe, 1);
    const out = get(probe, P.ankle_l).map((v, i) => v - get(x, P.ankle_l)[i]!) as V;
    const ol = Math.hypot(...out);
    expect(ol).toBeGreaterThan(0);
    // The ankle is moving the other way (further into the violation) at 3 cm a substep.
    const prev = new Float64Array(x);
    set(prev, P.ankle_l, get(x, P.ankle_l).map((v, i) => v + (out[i]! / ol) * 0.03) as V);
    solve(x, 1, prev);
    const vel = get(x, P.ankle_l).map((v, i) => v - prev[P.ankle_l * 3 + i]!) as V;
    // The velocity into the limit is gone and no kick out of it was added.
    expect(Math.abs(vel[0] * out[0] + vel[1] * out[1] + vel[2] * out[2]) / ol).toBeLessThan(1e-9);
    expect(Math.hypot(...vel)).toBeLessThan(1e-9);
  });
});

describe('ragdoll swing limits (limits.ts)', () => {
  it('keeps the spine from arching far back and the thigh from swinging far behind', () => {
    const x = standing();
    // Upper body bent 60° back over the pelvis (the limit is 30°).
    aim(x, P.chest, P.neck, [0, 0.5, -0.87]);
    expect(coneReadings(x)[0]![2]).toBeGreaterThan(1.5);
    // Left thigh 70° behind the coronal plane (the limit is 30°).
    aim(x, P.hip_l, P.knee_l, [0, -0.34, -0.94]);
    solve(x);
    expect(coneReadings(x)[0]![2]).toBeLessThan(1.02);
    const [hx, hy, hz] = get(x, P.hip_l);
    const [kx, ky, kz] = get(x, P.knee_l);
    const back = -(kz - hz) / Math.hypot(kx - hx, ky - hy, kz - hz);
    expect(back).toBeLessThan(Math.sin(30 * Math.PI / 180) + 0.02);
  });

  it('keeps an upper arm out of the space behind and across the back', () => {
    const x = standing();
    aim(x, P.shoulder_l, P.elbow_l, [-0.6, -0.2, -0.77]); // behind the back, across
    solve(x);
    const [sx, sy, sz] = get(x, P.shoulder_l);
    const [ex, ey, ez] = get(x, P.elbow_l);
    const l = Math.hypot(ex - sx, ey - sy, ez - sz);
    const front = (ez - sz) / l;
    const out = (ex - sx) / l;
    expect(front).toBeGreaterThan(-Math.sin(55 * Math.PI / 180) - 0.02);
    expect(out + Math.sin(50 * Math.PI / 180) + 0.9 * Math.min(0, front)).toBeGreaterThan(-0.02);
  });

  it('widens every limit to the start pose (a natural start never jumps)', () => {
    const x = standing();
    aim(x, P.knee_l, P.ankle_l, [-1, 0, 0]); // 90° out at the start: allowed for this bake
    aim(x, P.chest, P.neck, [0, 0.6, -0.8]);
    const state = prepareLimits(x);
    expect(state.twist[0]![1]).toBeCloseTo(90, 0);
    const y = new Float64Array(x);
    for (let i = 0; i < 20; i++) solveLimits(y, null, INV, state, 0.25);
    for (let i = 0; i < y.length; i++) expect(y[i]!).toBeCloseTo(x[i]!, 9);
  });
});

describe('ragdoll self-collision (collide.ts)', () => {
  it('pushes a wrist out of the trunk; a hand resting on the belly keeps its place', () => {
    const x = standing();
    const start = new Float64Array(x);
    set(x, P.wrist_l, [0.03, 1.15, 0.02]); // inside the trunk
    expect(selfPenetration(x)).toBeGreaterThan(0.1);
    const clear = selfClearances(start);
    for (let i = 0; i < 30; i++) solveSelfCollision(x, INV, clear);
    expect(selfPenetration(x)).toBeLessThan(1e-3);
    // Starting on the belly (closer than the contact distance): that distance is its clearance.
    const belly = standing();
    set(belly, P.wrist_r, [-0.05, 1.12, 0.14]);
    const kept = new Float64Array(belly);
    const own = selfClearances(belly);
    for (let i = 0; i < 10; i++) solveSelfCollision(belly, INV, own);
    for (const p of COLLIDERS) expect(get(belly, p)).toEqual(get(kept, p));
  });
});

describe('ragdoll bakes keep natural limbs', () => {
  it('a plain collapse ends with every bent knee and elbow in range and no arm in the trunk', () => {
    for (const seed of [1, 2, 3]) {
      const start = standing();
      const bake = bakeRagdoll({ start, support: flatSupport(0), seed });
      const last = sampleBake(bake, 10, new Float32Array(POINT_COUNT * 3));
      limbTwists(last).forEach(([bend, twist], k) => {
        if (bend < 20) return;
        const [lo, hi] = k < 2 ? KNEE_TWIST : ELBOW_TWIST;
        expect(twist).toBeGreaterThan(lo - 12);
        expect(twist).toBeLessThan(hi + 12);
      });
      expect(selfPenetration(last)).toBeLessThan(0.02);
      HINGES.forEach(([, , , max], k) => expect(hingeBend(last, k)).toBeLessThanOrEqual(max + 4));
      // No pop: no point moves faster than the speed cap (5 m/s) plus a little.
      const n = POINT_COUNT * 3;
      for (let f = 1; f < bake.count; f++) {
        for (let i = 0; i < POINT_COUNT; i++) {
          const d = Math.hypot(...[0, 1, 2].map((c) => bake.frames[f * n + i * 3 + c]! - bake.frames[(f - 1) * n + i * 3 + c]!));
          expect(d).toBeLessThan(0.2);
        }
      }
    }
  });
});
