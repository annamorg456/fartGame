import { describe, expect, it } from 'vitest';
import { DEFAULT_BODY } from '../body/params.ts';
import { garmentPoseWeights } from '../outfit/poseCorrectives.ts';
import { CAPSULES, capsuleDistance, capsuleEnd, capsuleRadii, capsuleRadius } from './capsules.ts';

describe('body proxy capsules (B10, SPEC §28.3)', () => {
  it('has 12 capsules on pelvis, spine, chest, head and the limbs', () => {
    expect(CAPSULES).toHaveLength(12);
    expect(Object.keys(capsuleRadii(DEFAULT_BODY, 'female'))).toContain('thigh_l');
  });

  it('radii grow with weight and limb thickness and scale with height', () => {
    const base = capsuleRadius('thigh', DEFAULT_BODY, 'female');
    expect(capsuleRadius('thigh', { ...DEFAULT_BODY, weight: 1 }, 'female')).toBeGreaterThan(base * 1.3);
    expect(capsuleRadius('thigh', { ...DEFAULT_BODY, weight: -1 }, 'female')).toBeLessThan(base * 0.7);
    expect(capsuleRadius('thigh', { ...DEFAULT_BODY, legThickness: 1 }, 'female')).toBeGreaterThan(base);
    expect(capsuleRadius('thigh', { ...DEFAULT_BODY, height: 1.12 }, 'female')).toBeCloseTo(base * 1.12);
    expect(capsuleRadius('upperarm', { ...DEFAULT_BODY, armThickness: 1 }, 'male')).toBeGreaterThan(capsuleRadius('upperarm', DEFAULT_BODY, 'male'));
  });

  it('resolves capsule ends from joints (extend, interpolate) and measures distance', () => {
    const joints: Record<string, [number, number, number]> = { neck_01: [0, 1.4, 0], head: [0, 1.5, 0], thigh_l: [0.1, 0.85, 0], thigh_r: [-0.1, 0.85, 0] };
    const joint = (n: string) => joints[n] ?? null;
    const top = capsuleEnd({ bone: 'head', from: 'neck_01', extend: 0.6 }, joint);
    expect(top?.[1]).toBeCloseTo(1.56);
    const hip = capsuleEnd({ bone: 'thigh_l', toward: 'thigh_r', t: 0.1 }, joint);
    expect(hip?.[0]).toBeCloseTo(0.08);
    expect(capsuleEnd({ bone: 'missing' }, joint)).toBeNull();
    const c = { id: 'x', a: [0, 0, 0] as [number, number, number], b: [0, 1, 0] as [number, number, number], radius: 0.1 };
    expect(capsuleDistance(c, [0.3, 0.5, 0])).toBeCloseTo(0.2);
    expect(capsuleDistance(c, [0, 1.2, 0])).toBeCloseTo(0.1);
    expect(capsuleDistance(c, [0.05, 0.5, 0])).toBeLessThan(0);
  });

  it('garment correctives follow the clip posture', () => {
    expect(garmentPoseWeights('sit')).toEqual({ sit: 1, lie: 0 });
    expect(garmentPoseWeights('lie_side')).toEqual({ sit: 0, lie: 1 });
    expect(garmentPoseWeights('stand')).toEqual({ sit: 0, lie: 0 });
    expect(garmentPoseWeights(undefined)).toEqual({ sit: 0, lie: 0 });
  });
});
