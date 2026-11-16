import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { sampleNumber, sampleTransform } from '../animation/timeline/sample.ts';
import type { Keyframe, KeyTransform } from '../animation/timeline/model.ts';
import type { Vec3 } from '../document/types.ts';
import { dollyZoomFocal, projectedSize } from './dollyZoom.ts';
import { angleBetweenDeg, quatOfDeg, segmentKeys, forwardOf } from './interpolate.ts';
import { MOVES, type MoveInput, type MovePlan, type MoveResult, planMove } from './moves.ts';
import { type CameraPathPoint, pathLength, pathPoseAt, pointAtDistance } from './path.ts';

const camera = { position: [0, 1.5, 5] as Vec3, rotationDeg: [0, 0, 0] as Vec3, aimDeg: [0, 0, 0] as Vec3, focalLengthMm: 35, rollDeg: 0 };
const input = (p: Partial<MoveInput>): MoveInput => ({
  kind: 'pan', start: 0, duration: 2, intensity: 30, direction: 1, easing: 'smooth', ease: 1, camera, ...p,
});
const ok = (r: MoveResult): MovePlan => {
  if ('error' in r) throw new Error(r.error);
  return r;
};
const sample = (keys: Keyframe<KeyTransform>[], t: number): KeyTransform => sampleTransform(keys, t, 'catmullRom')!;

describe('camera moves', () => {
  it('a 180° pan turns smoothly one way, with no flip', () => {
    const plan = ok(planMove(input({ kind: 'pan', intensity: 180 })));
    const keys = plan.transformKeys!;
    expect(keys.length).toBeGreaterThan(2);
    let prev = sample(keys, 0).rotationDeg;
    let total = 0;
    for (let i = 1; i <= 240; i++) {
      const now = sample(keys, (2 * i) / 240).rotationDeg;
      const step = angleBetweenDeg(prev, now);
      expect(step).toBeLessThan(5);
      total += step;
      prev = now;
    }
    expect(total).toBeCloseTo(180, 0);
    // Pan left: the view ends looking along +Z after half a turn.
    expect(forwardOf(quatOfDeg(prev))[2]).toBeCloseTo(1, 3);
  });

  it('an orbit of 180° keeps its radius and never jumps', () => {
    const target = { targetId: 'ann', point: [0, 1.5, 0] as Vec3 };
    const plan = ok(planMove(input({ kind: 'orbit', intensity: 180, duration: 6, target })));
    expect(plan.lookAt).toEqual({ targetId: 'ann' });
    const keys = plan.transformKeys!;
    let prev = sample(keys, 0);
    for (let i = 1; i <= 360; i++) {
      const now = sample(keys, (6 * i) / 360);
      const r = Math.hypot(now.position[0], now.position[2]);
      expect(r).toBeGreaterThan(4.85);
      expect(r).toBeLessThan(5.05);
      expect(Math.hypot(now.position[0] - prev.position[0], now.position[2] - prev.position[2])).toBeLessThan(0.2);
      expect(angleBetweenDeg(prev.rotationDeg, now.rotationDeg)).toBeLessThan(3);
      prev = now;
    }
    expect(prev.position[2]).toBeCloseTo(-5, 3);
  });

  it('dolly zoom keeps the subject the same size', () => {
    const target = { targetId: 'ann', point: [0, 1.5, 0] as Vec3 };
    const plan = ok(planMove(input({ kind: 'dollyZoom', intensity: 2, duration: 3, target })));
    const dz = plan.dollyZoom!;
    expect(dz.refDepth).toBeCloseTo(5);
    const size0 = projectedSize(1.7, dz.refDepth, dz.refFocalMm);
    for (let i = 0; i <= 30; i++) {
      const p = new Vector3(...sample(plan.transformKeys!, (3 * i) / 30).position);
      const depth = new Vector3(...target.point).sub(p).dot(new Vector3(0, 0, -1));
      expect(projectedSize(1.7, depth, dollyZoomFocal(dz.refFocalMm, dz.refDepth, depth))).toBeCloseTo(size0, 6);
    }
    // After the range the focal key holds the end value.
    expect(sampleNumber(plan.focalKeys, 10, 'log')).toBeCloseTo(35 * 3 / 5, 3);
  });

  it('crash zoom is short, eases in and adds an impact at its end', () => {
    expect(MOVES.crashZoom.easing).toBe('easeIn');
    const plan = ok(planMove(input({ kind: 'crashZoom', duration: 0.2, intensity: 3, easing: MOVES.crashZoom.easing, impact: { id: 'i1', seed: 4 } })));
    expect(plan.end - plan.start).toBeCloseTo(0.2);
    expect(plan.focalKeys![0]!.easing).toBe('easeIn');
    expect(plan.focalKeys![1]!.value).toBeCloseTo(105);
    expect(plan.impact?.t).toBeCloseTo(0.2);
  });

  it('a move that needs a target says so', () => {
    expect(planMove(input({ kind: 'orbit' }))).toEqual({ error: 'Orbit needs a target' });
  });
});

describe('segment keys', () => {
  it('keep the speed continuous where an eased end meets a linear middle', () => {
    const keys = segmentKeys(4, 0, 4, 'smooth', 1);
    expect(keys).toHaveLength(5);
    const values = keys.map((k, i) => ({ ...k, value: i / 4 })) as Keyframe<number>[];
    const speed = (t: number): number => (sampleNumber(values, t + 1e-4)! - sampleNumber(values, t - 1e-4)!) / 2e-4;
    const join = keys[1]!.t;
    expect(speed(join - 1e-3)).toBeCloseTo(speed(join + 1e-3), 1);
    expect(speed(0.0005)).toBeLessThan(0.05);
  });
});

describe('camera path', () => {
  const pts = (...p: Vec3[]): CameraPathPoint[] => p.map((position, i) => ({ id: `p${i}`, position }));

  it('measures the arc length of a straight path', () => {
    const line = pts([0, 1, 0], [1, 1, 0], [4, 1, 0]);
    expect(pathLength(line)).toBeCloseTo(4, 3);
    const mid = pointAtDistance(line, 0.5);
    expect(mid[0]).toBeCloseTo(2, 2);
  });

  it('travels equal distances in equal steps on a curve', () => {
    const curve = pts([0, 1, 0], [2, 1, 1], [3, 1, 3], [3, 1, 6]);
    const total = pathLength(curve);
    let prev = pointAtDistance(curve, 0);
    for (let i = 1; i <= 20; i++) {
      const p = pointAtDistance(curve, i / 20);
      expect(Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2])).toBeCloseTo(total / 20, 2);
      prev = p;
    }
  });

  it('eases the travel over its duration', () => {
    const path = { enabled: true, points: pts([0, 1, 0], [4, 1, 0]), start: 1, duration: 2, easing: 'smooth' as const, aim: 'tangent' as const };
    expect(pathPoseAt(path, 0).position[0]).toBeCloseTo(0);
    expect(pathPoseAt(path, 2).position[0]).toBeCloseTo(2, 2);
    expect(pathPoseAt(path, 1.2).position[0]).toBeLessThan(0.8 * 0.2 * 4);
    expect(pathPoseAt(path, 5).tangent[0]).toBeCloseTo(1);
  });
});
