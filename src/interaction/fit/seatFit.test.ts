// QR1 (SPEC §43.1), follow-up #44: the back lean shared between the pelvis and the spine (the spine's added extension
// capped), authored leans kept without a backrest, a soft backrest's give; the cross-legged targets (knees up and out,
// shins stacked, toes on the seat) and the lap rider's legs side by side in front of the base's knees.
import { describe, expect, it } from 'vitest';
import {
  backFit, backrestContactLean, backrestGap, FREE_LEAN, leanChest, MAX_SPINE_EXTENSION, splitLean, UPRIGHT,
} from './back.ts';
import { CROSS_STAGGER, type LegDims, legTarget, rideTarget } from './legs.ts';
import type { Support, Vec3 } from './support.ts';

const deg = (d: number): number => (d * Math.PI) / 180;
const pivot: Vec3 = [0, 0.1, 0];
const hips: Vec3 = [0, 0.02, 0.02];

describe('back lean', () => {
  it('shares a lean with the pelvis and caps the spine extension', () => {
    expect(splitLean(deg(10), false)).toEqual({ pelvis: 0, spine: deg(10) });
    const half = splitLean(deg(10), true);
    expect(half.pelvis).toBeCloseTo(deg(5), 9);
    expect(half.spine).toBeCloseTo(deg(5), 9);
    const big = splitLean(deg(24), true);
    expect(big.spine).toBeCloseTo(MAX_SPINE_EXTENSION, 9);
    expect(big.pelvis + big.spine).toBeCloseTo(deg(24), 9);
    // Leaning forward is not capped.
    expect(splitLean(deg(-12), true).spine).toBeCloseTo(deg(-6), 9);
  });

  it('touches a reclined backrest with less spine when the pelvis takes its share', () => {
    const chest: Vec3 = [0, 0.45, 0.02];
    const backrest = { distance: 0.12, y: 0.2, angleDeg: 16 };
    const spineOnly = backFit({ pivot, chest, chestRadius: 0.12, backrest });
    const shared = backFit({ pivot, chest, chestRadius: 0.12, backrest, hips });
    expect(spineOnly.touching && shared.touching).toBe(true);
    expect(spineOnly.pelvis).toBe(0);
    expect(shared.pelvis).toBeGreaterThan(0);
    expect(shared.spine).toBeLessThan(spineOnly.spine * 0.6);
    // Both bring the back onto the backrest.
    expect(Math.abs(backrestGap(leanChest(chest, pivot, shared.lean, hips), 0.12, backrest))).toBeLessThan(1e-3);
  });

  it('presses into a soft backrest by its give', () => {
    const chest: Vec3 = [0, 0.45, -0.02];
    const backrest = { distance: 0.12, y: 0.2, angleDeg: 0 };
    const hard = backrestContactLean(pivot, chest, 0.12, backrest)!;
    const soft = backrestContactLean(pivot, chest, 0.12, backrest, undefined, 0.02)!;
    expect(soft).toBeGreaterThan(hard);
    expect(backrestGap(leanChest(chest, pivot, soft), 0.12, backrest)).toBeCloseTo(-0.02, 3);
  });

  it('keeps an authored lean without a backrest and only brings back what is beyond the free band', () => {
    // 10° forward of vertical (7° from the slight forward upright): kept.
    const forward: Vec3 = [0, 0.1 + 0.35 * Math.cos(deg(10)), 0.35 * Math.sin(deg(10))];
    expect(backFit({ pivot, chest: forward, chestRadius: 0.12, backrest: null }).lean).toBeCloseTo(0, 9);
    // 20° back: brought to the edge of the band.
    const back: Vec3 = [0, 0.1 + 0.35 * Math.cos(deg(20)), -0.35 * Math.sin(deg(20))];
    const fit = backFit({ pivot, chest: back, chestRadius: 0.12, backrest: null });
    expect(fit.touching).toBe(false);
    expect(fit.lean).toBeCloseTo(-(deg(20) + UPRIGHT - FREE_LEAN), 6);
  });
});

const DIMS: LegDims = { thigh: 0.42, shin: 0.42, ankleHeight: 0.07, shinRadius: 0.05 };
const SUPPORT: Support = { seatY: 0, floorY: null, footRestY: null, depth: 0.05, backrest: null, armrests: [], walls: null };

describe('cross-legged legs', () => {
  const leg = (side: 'l' | 'r'): { hip: Vec3; knee: Vec3; ankle: Vec3 } => {
    const x = side === 'l' ? 0.09 : -0.09;
    return { hip: [x, 0.09, 0], knee: [x, 0.09, 0.42], ankle: [x, -0.33, 0.42] };
  };
  it('crosses each ankle under the other thigh, knees out and up, the right shin in front, toes on the seat', () => {
    const l = legTarget('cross-legged', { side: 'l', leg: leg('l'), dims: DIMS, support: SUPPORT, t: 0 });
    const r = legTarget('cross-legged', { side: 'r', leg: leg('r'), dims: DIMS, support: SUPPORT, t: 0 });
    expect(l.ankle[0]).toBeLessThan(0);
    expect(r.ankle[0]).toBeGreaterThan(0);
    expect(r.ankle[2] - l.ankle[2]).toBeCloseTo(CROSS_STAGGER * DIMS.thigh, 9);
    for (const [t, sign] of [[l, 1], [r, -1]] as const) {
      expect(t.pole[0] * sign).toBeGreaterThan(0.09);
      expect(t.pole[1]).toBeGreaterThan(0.09 + 0.4 * DIMS.thigh);
      expect(t.toeMinY).toBeGreaterThanOrEqual(SUPPORT.seatY);
      expect(Math.hypot(t.ankle[0] - (sign * 0.09), t.ankle[1] - 0.09, t.ankle[2])).toBeLessThan(DIMS.thigh + DIMS.shin);
    }
  });
});

describe('lap rider legs', () => {
  it('hangs the legs side by side, the shins in front of the base knees', () => {
    const hip: Vec3 = [0.09, 0.09, 0];
    const ctx = { side: 'l' as const, leg: { hip, knee: [0.09, 0.09, 0.42] as Vec3, ankle: [0.09, -0.33, 0.42] as Vec3 }, dims: DIMS, support: SUPPORT, t: 0 };
    const t = rideTarget('together', ctx, 0.25, 'l', 0.3);
    expect(t.ankle[0]).toBeCloseTo(0.081, 3); // about hip width, not around the base
    expect(t.ankle[2]).toBeGreaterThanOrEqual(0.3 + DIMS.shinRadius);
    expect(rideTarget('straddle', ctx, 0.25).ankle[0]).toBeGreaterThan(0.3);
  });
});
