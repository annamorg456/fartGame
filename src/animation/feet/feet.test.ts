import { describe, expect, it } from 'vitest';
import { doubleSupport, feetAt, liftsFeet, stanceAt } from './contacts.ts';
import { footGround, groundOptions } from './ground.ts';
import { hipDrop, stepShift, turnAbout } from './lock.ts';
import { type FootMode, footCorrection, footStateAt, MAX_TWIST, planFeet, STEP_S } from './plan.ts';
import { distanceAt, distanceTable, matchWalk, type RootPathFn, strideFor, timeAtDistance, totalDistance } from './walk.ts';

const STAND: FootMode = { weight: 1, walk: 0, planted: { l: true, r: true }, offset: { l: 0, r: 0 } };

describe('foot contact windows', () => {
  const walk = { l: [[0.1, 0.7]] as Array<[number, number]>, r: [[0.75, 1.35]] as Array<[number, number]> };

  it('plants a foot inside its window and ramps the lock at the ends', () => {
    expect(stanceAt(walk.l, 0.4, 1.33, true)).toMatchObject({ planted: true, weight: 1 });
    expect(stanceAt(walk.l, 0.9, 1.33, true).planted).toBe(false);
    const edge = stanceAt(walk.l, 0.12, 1.33, true);
    expect(edge.planted).toBe(true);
    expect(edge.weight).toBeGreaterThan(0);
    expect(edge.weight).toBeLessThan(1);
  });

  it('wraps a loop window past the clip end', () => {
    // r runs 0.75–1.35 on a 1.33 s loop: 0.01 s into the next cycle it is still planted.
    expect(stanceAt(walk.r, 0.01, 1.33, true).planted).toBe(true);
    expect(stanceAt(walk.r, 0.05, 1.33, true).planted).toBe(false);
  });

  it('plants both feet for clips without contacts and finds double support', () => {
    expect(feetAt(undefined, 2, 4, true).l.planted).toBe(true);
    expect(liftsFeet(undefined, 4)).toBe(false);
    expect(liftsFeet(walk, 1.33)).toBe(true);
    const both = doubleSupport({ l: [[0, 0.75]], r: [[0.6, 1.4]] }, 1.33, true);
    expect(both.length).toBeGreaterThan(0);
    expect(both.some((c) => c > 0.55 && c < 0.8)).toBe(true);
  });
});

describe('speed matching', () => {
  const straight = (speed: number): RootPathFn => (t) => ({ x: 0, z: Math.max(0, t) * speed, yaw: 0 });

  it('measures the distance walked and inverts it', () => {
    const table = distanceTable(straight(1.2), 0, 2);
    expect(totalDistance(table)).toBeCloseTo(2.4, 6);
    expect(distanceAt(table, 1)).toBeCloseTo(1.2, 6);
    expect(timeAtDistance(table, 0.6)).toBeCloseTo(0.5, 6);
  });

  it('fits whole steps with a bounded stride', () => {
    const { n, stride } = strideFor(2.0, 0.9, 1.33);
    expect(n).toBe(3);
    expect(stride).toBeGreaterThan(0.75);
    expect(stride).toBeLessThan(1.25);
    expect(n * stride * 0.9 * 1.33 / 2).toBeCloseTo(2.0, 6);
  });

  it('advances the cycle with the distance, not the clock', () => {
    const match = matchWalk({ path: straight(0.9), start: 0, end: 2, speed: 0.9, duration: 1.33 });
    expect(match).not.toBeNull();
    const m = match!;
    // At the clip's own speed the clip time grows by about 1 s per second (scaled by the stride fit).
    const a = m.clipTime(0.2);
    const b = m.clipTime(0.4);
    expect(((b - a + 1.33) % 1.33) * m.stride).toBeCloseTo(0.2, 2);
    // A path at half the speed plays the cycle at half the rate.
    const slow = matchWalk({ path: straight(0.45), start: 0, end: 4, speed: 0.9, duration: 1.33 })!;
    expect(((slow.clipTime(0.4) - slow.clipTime(0.2) + 1.33) % 1.33) * slow.stride).toBeCloseTo(0.1, 2);
    // Standing still: the clock plays it.
    expect(matchWalk({ path: () => ({ x: 0, z: 0, yaw: 0 }), start: 0, end: 2, speed: 0.9, duration: 1.33 })).toBeNull();
  });
});

describe('foot plan', () => {
  it('keeps both feet locked while standing still', () => {
    const path: RootPathFn = () => ({ x: 0, z: 0, yaw: 0 });
    const plan = planFeet({ start: 0, end: 2, path, mode: () => STAND, halfWidth: 0.1, scale: 1 });
    expect(plan.l.every((s) => s.kind === 'lock')).toBe(true);
    const c = footCorrection(plan, { path, mode: () => STAND, halfWidth: 0.1, scale: 1 }, 'l', 1.5)!;
    expect(Math.hypot(c.dx, c.dz)).toBeLessThan(1e-9);
  });

  it('steps when turning on the spot instead of spinning on fixed feet', () => {
    // 90° turn over 0.6 s from t = 0.5.
    const path: RootPathFn = (t) => ({ x: 0, z: 0, yaw: (Math.PI / 2) * Math.min(1, Math.max(0, (t - 0.5) / 0.6)) });
    const plan = planFeet({ start: 0, end: 3, path, mode: () => STAND, halfWidth: 0.1, scale: 1 });
    const steps = [...plan.l, ...plan.r].filter((s) => s.kind === 'step');
    expect(steps.length).toBeGreaterThanOrEqual(2);
    // The left foot leads a left turn, and never both feet in the air at once.
    const first = [...plan.l.map((s) => ({ ...s, side: 'l' })), ...plan.r.map((s) => ({ ...s, side: 'r' }))]
      .filter((s) => s.kind === 'step').sort((a, b) => a.t0 - b.t0)[0]!;
    expect(first.side).toBe('l');
    for (const a of plan.l.filter((s) => s.kind === 'step')) {
      for (const b of plan.r.filter((s) => s.kind === 'step')) expect(a.t1 <= b.t0 + 1e-9 || b.t1 <= a.t0 + 1e-9).toBe(true);
    }
    // At the end both feet face the new way and sit at the stance width.
    for (const side of ['l', 'r'] as const) {
      const s = footStateAt(plan, side, 3, 1)!;
      expect(Math.abs(s.pose.yaw - Math.PI / 2)).toBeLessThan(0.35);
    }
    const mid = footStateAt(plan, first.side as 'l', first.t0 + STEP_S / 2, 1)!;
    expect(mid.lift).toBeGreaterThan(0.03);
  });

  it('never twists a foot past the limit on a fast turn', () => {
    const path: RootPathFn = (t) => ({ x: 0, z: 0, yaw: Math.PI * Math.min(1, Math.max(0, t - 1)) });
    const input = { start: 0, end: 3, path, mode: () => STAND, halfWidth: 0.1, scale: 1 };
    const plan = planFeet(input);
    for (let t = 0; t <= 3; t += 0.05) {
      for (const side of ['l', 'r'] as const) {
        const c = footCorrection(plan, input, side, t);
        if (c) expect(Math.abs(c.dyaw)).toBeLessThanOrEqual(MAX_TWIST + 1e-9);
      }
    }
  });

  it('does not step for a small turn', () => {
    const path: RootPathFn = (t) => ({ x: 0, z: 0, yaw: (Math.PI / 8) * Math.min(1, Math.max(0, t - 0.5)) });
    const plan = planFeet({ start: 0, end: 1.2, path, mode: () => STAND, halfWidth: 0.1, scale: 1 });
    expect([...plan.l, ...plan.r].some((s) => s.kind === 'step')).toBe(false);
  });

  it('re-anchors planted feet at a teleport (a cut) instead of stepping over from the old place', () => {
    // Standing at x 0 facing +Z, then one frame later at x 2.6 facing 107° away (two keys 1/30 s apart at t = 1).
    const path: RootPathFn = (t) => (t < 1 - 1 / 30 ? { x: 0, z: 0, yaw: 0 } : t < 1
      ? { x: 2.6 * (t - (1 - 1 / 30)) * 30, z: 0, yaw: -1.87 * (t - (1 - 1 / 30)) * 30 } : { x: 2.6, z: 0, yaw: -1.87 });
    const input = { start: 0, end: 2, path, mode: () => STAND, halfWidth: 0.1, scale: 1 };
    const plan = planFeet(input);
    expect([...plan.l, ...plan.r].some((s) => s.kind === 'step' && s.t0 >= 1 - 1e-6)).toBe(false);
    for (const t of [1, 1.2, 1.6]) {
      for (const side of ['l', 'r'] as const) {
        const c = footCorrection(plan, input, side, t)!;
        expect(Math.hypot(c.dx, c.dz), `${side} at ${t}`).toBeLessThan(1e-6);
        expect(Math.abs(c.dyaw)).toBeLessThan(1e-6);
      }
    }
  });

  it('locks walking feet in their contact windows and lets them go in the swing', () => {
    const path: RootPathFn = (t) => ({ x: 0, z: t * 0.9, yaw: 0 });
    const mode = (t: number): FootMode => {
      const c = t % 1.2;
      const l = c < 0.7;
      const r = c > 0.6 || c < 0.1;
      return { weight: 1, walk: 1, planted: { l, r }, offset: { l: l ? 0.9 * (0.7 - 2 * c) / 2 : 0, r: 0 } };
    };
    const plan = planFeet({ start: 0, end: 2.4, path, mode, halfWidth: 0.1, scale: 1 });
    expect(plan.l.some((s) => s.kind === 'free')).toBe(true);
    expect(plan.l.some((s) => s.kind === 'lock')).toBe(true);
    // The model and the lock agree on a matched walk: the correction stays small.
    const c = footCorrection(plan, { path, mode, halfWidth: 0.1, scale: 1 }, 'l', 0.4)!;
    expect(Math.hypot(c.dx, c.dz)).toBeLessThan(0.02);
  });
});

describe('ankle alignment and hip adjustment', () => {
  it('pitches the foot along a slope and lifts it onto a rug', () => {
    const o = groundOptions(0, 0.14, 1);
    const rug = footGround({ y: 0.012, normal: [0, 1, 0] }, { y: 0.012, normal: [0, 1, 0] }, o);
    expect(rug.lift).toBeCloseTo(0.012, 6);
    expect(rug.pitch).toBeCloseTo(0, 6);
    const slope = footGround({ y: 0.0, normal: [0, 0.97, -0.24] }, { y: 0.035, normal: [0, 0.97, -0.24] }, o);
    expect(slope.pitch).toBeGreaterThan(0.2);
    expect(slope.pitch).toBeLessThan(0.45);
    // A couch seat 45 cm up beside the character is not stood on.
    expect(footGround({ y: 0.45, normal: [0, 1, 0] }, null, o).lift).toBe(0);
    // Rolled: the left edge up when the surface tilts toward the right.
    expect(footGround({ y: 0, normal: [-0.2, 0.98, 0] }, { y: 0, normal: [-0.2, 0.98, 0] }, o).roll).toBeGreaterThan(0);
  });

  it('drops the hips just enough to reach a far foot', () => {
    const leg = { hip: [0, 0.9, 0] as [number, number, number], reach: 0.85, weight: 1 };
    expect(hipDrop([{ ...leg, target: [0, 0.08, 0.1] }], 0.08)).toBe(0);
    const d = hipDrop([{ ...leg, target: [0, 0.08, 0.4] }], 0.08);
    expect(d).toBeGreaterThan(0);
    expect(d).toBeLessThanOrEqual(0.08);
    expect(stepShift({ l: 0.5, r: 0 }, 1)).toBeLessThan(0);
    const p = turnAbout([0.1, 0, 0], [0, 0, 0], Math.PI / 2);
    expect(p[2]).toBeCloseTo(-0.1, 6);
  });
});
