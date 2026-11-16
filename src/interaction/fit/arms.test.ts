// Follow-up #44: reach-solved hand targets. Lying 'sides' (a relaxed arm's length, a hand already by the side settles
// in place, continuously), 'chest' on the belly inside the support, the lying resting weight, and the lap target kept
// within reach (slid back toward the hip, or none).
import { describe, expect, it } from 'vitest';
import {
  type ArmJoints, armLength, HAND_REST, LAP_REACH, LYING_REACH, LYING_WRIST, type LyingArmInput, lyingHandTarget, lyingRestingWeight,
  SIDES_NEAR, sitHandTarget, THIGH_REST_RANGE, thighRestTarget,
} from './arms.ts';
import type { Vec3 } from './support.ts';
import { thighTop } from './thighSurface.ts';

const d = (p: Vec3, q: Vec3): number => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

/** A body lying on its back along +z (head toward +z) on a surface at y = 0; its left is +x. */
function lying(wrist: Vec3, extra: Partial<LyingArmInput> = {}): LyingArmInput {
  const arm: ArmJoints = { shoulder: [0.2, 0.12, 0.45], elbow: [0.25, 0.08, 0.19], wrist };
  return {
    side: 'l', arm, pelvis: [0, 0.1, 0], chest: [0, 0.12, 0.35], head: [0, 0.12, 0.65], axis: [0, 0, 1], left: [1, 0, 0], up: [0, 1, 0],
    surfaceY: 0, scale: 1, ...extra,
  };
}

describe('lying hand targets (follow-up #44)', () => {
  it("'sides': the hand by the hip at a relaxed arm's length, on the surface, the elbow sagging toward it", () => {
    const input = lying([0.45, 0.3, 0.3]); // far from the rest: a raised hand
    const t = lyingHandTarget('sides', input);
    expect(d(t.wrist, input.arm.shoulder)).toBeCloseTo(LYING_REACH * armLength(input.arm), 6);
    expect(t.wrist[1]).toBeCloseTo(LYING_WRIST, 6);
    expect(t.wrist[0]).toBeCloseTo(0.26, 6); // 6 cm wider than the shoulder
    expect(t.wrist[2]).toBeLessThan(input.arm.shoulder[2] - 0.3); // toward the feet
    expect(t.pole[1]).toBeLessThan(input.arm.shoulder[1]); // the elbow bends toward the surface
    expect(t.pole[0]).toBeGreaterThan(input.arm.shoulder[0]); // and out
  });

  it("'sides': a hand already by the side keeps its place and only settles onto the surface", () => {
    const rest = lyingHandTarget('sides', lying([0.45, 0.3, 0.3])).wrist;
    const near: Vec3 = [rest[0] + 0.02, 0.01, rest[2] - 0.03];
    const t = lyingHandTarget('sides', lying(near));
    expect(t.wrist[0]).toBeCloseTo(near[0], 6);
    expect(t.wrist[2]).toBeCloseTo(near[2], 6);
    expect(t.wrist[1]).toBeCloseTo(LYING_WRIST, 6);
  });

  it("'sides': the target moves continuously as the clip hand leaves its rest", () => {
    const rest = lyingHandTarget('sides', lying([0.45, 0.3, 0.3])).wrist;
    let prev: Vec3 | null = null;
    for (let k = 0; k <= 60; k++) {
      const off = (k / 60) * 0.15;
      const t = lyingHandTarget('sides', lying([rest[0] + off, rest[1], rest[2]])).wrist;
      if (prev) expect(d(t, prev)).toBeLessThan(0.01);
      prev = t;
    }
    // Past the far threshold it is the rest itself (a relaxed arm's length away, on the surface).
    const input = lying([rest[0] + SIDES_NEAR[1] + 0.03, rest[1], rest[2]]);
    const far = lyingHandTarget('sides', input).wrist;
    expect(d(far, input.arm.shoulder)).toBeCloseTo(LYING_REACH * armLength(input.arm), 6);
    expect(far[1]).toBeCloseTo(LYING_WRIST, 6);
  });

  it("'chest': the hand on the belly, inside a narrow support, the elbow dropped beside the torso", () => {
    const t = lyingHandTarget('chest', lying([0.3, 0.05, 0.1], { bellyTop: 0.21, halfWidth: 0.27 }));
    expect(t.wrist[1]).toBeCloseTo(0.21 + 0.035, 6);
    expect(t.wrist[0]).toBeCloseTo(0.07, 6);
    expect(t.wrist[2]).toBeCloseTo(0.1575, 6);
    expect(t.pole[1]).toBeLessThan(0.12);
    expect(t.pole[0]).toBeLessThanOrEqual(0.27 - 0.05 + 1e-9); // kept inside the support
  });

  it('takes resting hands only: by the hip or on the belly, not at the face or raised', () => {
    const pelvis: Vec3 = [0, 0.1, 0];
    const neck: Vec3 = [0, 0.12, 0.5];
    expect(lyingRestingWeight([0.3, 0.05, 0], pelvis, neck, 1)).toBeCloseTo(1, 6);
    expect(lyingRestingWeight([0.07, 0.24, 0.16], pelvis, neck, 1)).toBeCloseTo(1, 6);
    expect(lyingRestingWeight([0.05, 0.25, 0.62], pelvis, neck, 1)).toBe(0); // at the face
    expect(lyingRestingWeight([0.3, 0.5, 0.2], pelvis, neck, 1)).toBe(0); // in the air
  });
});

describe('seated hand targets within reach (follow-up #44)', () => {
  const arm: ArmJoints = { shoulder: [0.18, 0.55, 0], elbow: [0.2, 0.3, 0], wrist: [0.2, 0.1, 0.1] };
  const base = {
    side: 'l' as const, arm, reach: 0.55, hip: [0.09, 0.09, 0] as Vec3, knee: [0.09, 0.09, 0.42] as Vec3, thighRadius: 0.077,
    seatY: 0, armrest: undefined, legs: 'feet-down' as const, choice: 'auto' as const, scale: 1,
  };

  it('rests 40% along the thigh (30% with dangling legs)', () => {
    expect(sitHandTarget(base)!.wrist[2]).toBeCloseTo(0.4 * 0.42, 6);
    expect(sitHandTarget({ ...base, legs: 'dangling' })!.wrist[2]).toBeCloseTo(0.3 * 0.42, 6);
  });

  it('slides back toward the hip until within LAP_REACH, and gives none past reach', () => {
    const short = sitHandTarget({ ...base, reach: 0.415 })!;
    expect(d(short.wrist, arm.shoulder)).toBeLessThanOrEqual(LAP_REACH * 0.415 + 1e-6);
    expect(short.wrist[2]).toBeLessThan(0.4 * 0.42);
    expect(sitHandTarget({ ...base, reach: 0.4 })).toBeNull();
  });

  it('keeps straight legs on narrow seats on the thighs, not beside the hips off the seat', () => {
    const narrow = sitHandTarget({ ...base, legs: 'legs-straight', seatDepth: 0.12 })!;
    expect(narrow.wrist[2]).toBeCloseTo(0.3 * 0.42, 6);
    const deep = sitHandTarget({ ...base, legs: 'legs-straight', seatDepth: 0.5 })!;
    expect(deep.wrist[0]).toBeCloseTo(0.09 + 0.12, 6);
  });

  it('keeps the hands off a lap a rider sits on: beside the hips with room, else the clip arm', () => {
    const roomy = sitHandTarget({ ...base, seatDepth: 0.5, lapTaken: true })!;
    expect(roomy.wrist[0]).toBeCloseTo(0.09 + 0.12, 6);
    expect(roomy.wrist[2]).toBeCloseTo(0.04, 6);
    expect(sitHandTarget({ ...base, seatDepth: 0.12, lapTaken: true })).toBeNull();
    expect(sitHandTarget({ ...base, legs: 'knees-up', seatDepth: 0.5, lapTaken: true })!.wrist[2]).toBeCloseTo(0.04, 6);
    expect(sitHandTarget({ ...base, choice: 'lap', seatDepth: 0.12, lapTaken: true })).toBeNull();
  });

  it('lands on the morphed top of the thigh, not on its capsule (inside the flesh)', () => {
    const t = sitHandTarget(base)!;
    expect(t.wrist[1]).toBeCloseTo(0.09 + thighTop(0.4, 0.077, 1) + HAND_REST, 6);
    expect(t.wrist[1]).toBeGreaterThan(0.09 + 0.077 + HAND_REST + 0.02);
  });

  it("keeps a clip hand resting on its thigh where it is, lifted onto the thigh's surface", () => {
    const onKnee: ArmJoints = { ...arm, wrist: [0.1, 0.2, 0.33] };
    const t = sitHandTarget({ ...base, arm: onKnee, reach: 0.7 })!;
    expect(t.kind).toBe('thigh');
    expect(t.wrist[0]).toBeCloseTo(0.1, 9);
    expect(t.wrist[2]).toBeCloseTo(0.33, 9);
    expect(t.wrist[1]).toBeGreaterThan(0.2);
    // Out of reach there: the usual lap target.
    expect(sitHandTarget({ ...base, arm: onKnee, reach: 0.5 })!.kind).toBeUndefined();
  });
});

describe('a clip hand resting on its thigh (follow-up #44)', () => {
  const hip: Vec3 = [0.09, 0.09, 0];
  const knee: Vec3 = [0.09, 0.09, 0.42];
  const arm = (wrist: Vec3): ArmJoints => ({ shoulder: [0.18, 0.55, 0], elbow: [0.2, 0.3, 0], wrist });

  it('goes HAND_REST over the surface at its own place', () => {
    const t = thighRestTarget('l', arm([0.08, 0.15, 0.2]), hip, knee, 0.077, 1)!;
    expect(t.wrist[0]).toBe(0.08);
    expect(t.wrist[2]).toBe(0.2);
    expect(t.wrist[1]).toBeGreaterThan(0.09 + thighTop(0.476, 0.077, 1) - 0.005 + HAND_REST);
  });

  it('only ever lifts: a clip hand already over the surface keeps its place exactly', () => {
    const top = 0.09 + thighTop(0.476, 0.077, 1) + HAND_REST;
    const above = arm([0.08, top + 0.03, 0.2]);
    const t = thighRestTarget('l', above, hip, knee, 0.077, 1)!;
    expect(t.kind).toBe('thigh');
    expect(t.wrist).toEqual(above.wrist);
    // Sunk into the thigh: lifted, never lowered.
    expect(thighRestTarget('l', arm([0.08, top - 0.04, 0.2]), hip, knee, 0.077, 1)!.wrist[1]).toBeGreaterThan(top - 0.04);
  });

  it('reads the surface under the palm, not at the wrist on the thigh edge', () => {
    // The wrist on the outer edge of the thigh, the forearm pointing in across it: the palm bears on the higher top.
    const edge: ArmJoints = { shoulder: [0.3, 0.55, 0.2], elbow: [0.25, 0.3, 0.2], wrist: [0.165, 0.12, 0.2] };
    const atWrist = 0.09 + 0.05 + HAND_REST;
    const t = thighRestTarget('l', edge, hip, knee, 0.077, 1)!;
    expect(t.wrist[1]).toBeGreaterThan(atWrist);
  });

  it('is none for a hand beside the thigh, past the knee, far above it, or on an upright thigh', () => {
    expect(thighRestTarget('l', arm([0.25, 0.15, 0.2]), hip, knee, 0.077, 1)).toBeNull();
    expect(thighRestTarget('l', arm([0.09, 0.15, 0.5]), hip, knee, 0.077, 1)).toBeNull();
    expect(thighRestTarget('l', arm([0.09, 0.09 + 0.2 + THIGH_REST_RANGE + 0.05, 0.2]), hip, knee, 0.077, 1)).toBeNull();
    expect(thighRestTarget('l', arm([0.09, 0.5, 0.02]), [0.09, 0.9, 0], [0.09, 0.48, 0.03], 0.077, 1)).toBeNull();
  });
});
