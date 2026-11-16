import { describe, expect, it } from 'vitest';
import { blendShapes, isPointing, mixShapes, POSE_SHAPES, relaxDeficit } from './fingers.ts';
import { gripFor, gripShape } from './grips.ts';
import { chooseHandTarget, type HandCandidate, restAt } from './targets.ts';
import { DEFAULT_LIMBS, isDefaultLimbs, limbsOf, mergeLimbs, withRestKey } from '../limbs.ts';

describe('hand target choice', () => {
  const up: [number, number, number] = [0, 1, 0];
  const base = { side: 'l' as const, shoulder: [0.2, 1.0, 0] as [number, number, number], wrist: [0.25, 0.6, 0.1] as [number, number, number], reach: 0.55 };

  it('prefers an armrest in reach over the knee, and skips what is out of reach', () => {
    const candidates: HandCandidate[] = [
      { kind: 'knee', point: [0.15, 0.6, 0.3], normal: up },
      { kind: 'armrest', point: [0.3, 0.62, 0.05], normal: up },
      { kind: 'table', point: [0.2, 0.75, 1.2], normal: up },
    ];
    expect(chooseHandTarget({ ...base, candidates })?.kind).toBe('armrest');
    expect(chooseHandTarget({ ...base, candidates: candidates.filter((c) => c.kind !== 'armrest') })?.kind).toBe('knee');
    expect(chooseHandTarget({ ...base, candidates: [candidates[2]!] })).toBeNull();
  });

  it('lets a keyed shoulder win and limits standing hands to nearby targets', () => {
    const candidates: HandCandidate[] = [
      { kind: 'armrest', point: [0.3, 0.62, 0.05], normal: up },
      { kind: 'shoulder', point: [0.5, 1.2, 0.1], normal: up },
    ];
    expect(chooseHandTarget({ ...base, candidates })?.kind).toBe('shoulder');
    expect(chooseHandTarget({ ...base, candidates: [candidates[0]!], maxMove: 0.05 })).toBeNull();
  });

  it('blends keyed rests in and out', () => {
    const keys = [{ t: 1, hand: 'r' as const, target: { id: 'b', side: 'l' as const } }, { t: 3, hand: 'r' as const, target: null }];
    expect(restAt(keys, 'r', 0.5).weight).toBe(0);
    expect(restAt(keys, 'r', 1.2).weight).toBeGreaterThan(0);
    expect(restAt(keys, 'r', 2).weight).toBe(1);
    expect(restAt(keys, 'r', 3.2).target?.id).toBe('b');
    expect(restAt(keys, 'r', 4).weight).toBe(0);
    expect(restAt(keys, 'l', 2).weight).toBe(0);
  });
});

describe('finger poses', () => {
  it('blends library poses by weight', () => {
    const half = blendShapes({ relaxed: 1, 'loose-fist': 1 });
    const expected = (POSE_SHAPES.relaxed.index.curl[1] + POSE_SHAPES['loose-fist'].index.curl[1]) / 2;
    expect(half.index.curl[1]).toBeCloseTo(expected, 6);
    expect(blendShapes({})).toEqual(POSE_SHAPES.relaxed);
    expect(mixShapes(POSE_SHAPES.open, POSE_SHAPES.point, 1).middle.curl[0]).toBeCloseTo(POSE_SHAPES.point.middle.curl[0], 6);
  });

  it('never leaves a finger straight unless the hand points', () => {
    expect(relaxDeficit('middle', 1, 0, false)).toBeGreaterThan(0);
    expect(relaxDeficit('middle', 1, 40, false)).toBe(0);
    const point = { thumb: [30, 34, 24], index: [2, 3, 2], middle: [82, 95, 60], ring: [84, 95, 60], pinky: [86, 95, 60] };
    expect(isPointing(point)).toBe(true);
    expect(relaxDeficit('index', 0, 0, true)).toBe(0);
    for (const id of ['relaxed', 'loose-fist', 'open', 'small-grip', 'large-grip', 'draped'] as const) {
      const s = POSE_SHAPES[id];
      expect(s.middle.curl.some((c) => c > 2)).toBe(true);
    }
  });

  it('fits grips to the held prop', () => {
    expect(gripFor({ prop: 'phone' })).toBe('phone');
    expect(gripFor({ prank: 'freshener' })).toBe('spraycan');
    expect(gripFor({ prank: 'clothespin' })).toBeNull();
    // The spray can's index rests on the nozzle: straighter than the wrapped middle finger.
    const can = gripShape('spraycan');
    expect(can.index.curl[0]).toBeLessThan(can.middle.curl[0]);
  });
});

describe('limb settings', () => {
  it('defaults when absent and drops back to absent on defaults', () => {
    expect(limbsOf({})).toEqual({ ...DEFAULT_LIMBS, handPose: { l: 'auto', r: 'auto' }, rests: [] });
    const changed = mergeLimbs(limbsOf({}), { feet: false, handPose: { l: 'point', r: 'auto' } });
    expect(changed.feet).toBe(false);
    expect(changed.handPose.l).toBe('point');
    expect(isDefaultLimbs(changed)).toBe(false);
    expect(isDefaultLimbs(mergeLimbs(changed, { feet: true, handPose: { l: 'auto', r: 'auto' } }))).toBe(true);
    const keyed = withRestKey([], 1, 'r', { id: 'b', side: 'l' });
    expect(keyed).toHaveLength(1);
    expect(withRestKey(keyed, 1, 'r', undefined)).toHaveLength(0);
  });
});
