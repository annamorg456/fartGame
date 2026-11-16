import { describe, expect, it } from 'vitest';
import { palmNormal, type PalmJoints, type Vec3 } from './palmFrame.ts';

// A character facing +z, its left at +x, arms hanging with the thumbs forward: palms face the thighs.
const leftHanging: PalmJoints = { wrist: [0.3, 0.8, 0], middle: [0.3, 0.7, 0.01], index: [0.3, 0.71, 0.04], pinky: [0.3, 0.72, -0.03] };
const mirror = (p: Vec3): Vec3 => [-p[0], p[1], p[2]];
const mirrored = (j: PalmJoints): PalmJoints => ({ wrist: mirror(j.wrist), middle: mirror(j.middle), index: mirror(j.index), pinky: mirror(j.pinky) });

describe('palmNormal', () => {
  it('points out of the palm toward the body for hanging arms', () => {
    const l = palmNormal('l', leftHanging);
    const r = palmNormal('r', mirrored(leftHanging));
    expect(l?.[0]).toBeLessThan(-0.95);
    expect(r?.[0]).toBeGreaterThan(0.95);
  });

  it('mirrors between the hands (the same correction turns them the mirrored way)', () => {
    // A left hand flat on the floor, fingers toward +z, the index knuckle inward (-x), a little rolled.
    const left: PalmJoints = { wrist: [0.3, 0.05, 0.2], middle: [0.3, 0.04, 0.29], index: [0.27, 0.045, 0.28], pinky: [0.34, 0.035, 0.275] };
    const l = palmNormal('l', left);
    const r = palmNormal('r', mirrored(left));
    expect(l).not.toBeNull();
    expect(r).not.toBeNull();
    expect(r?.[0]).toBeCloseTo(-(l?.[0] ?? 0), 9);
    expect(r?.[1]).toBeCloseTo(l?.[1] ?? 0, 9);
    expect(r?.[2]).toBeCloseTo(l?.[2] ?? 0, 9);
    // Palm down: the normal points to the floor.
    expect(l?.[1]).toBeLessThan(-0.6);
  });

  it('is a unit vector perpendicular to the metacarpals', () => {
    const n = palmNormal('l', leftHanging);
    if (!n) throw new Error('no normal');
    expect(Math.hypot(...n)).toBeCloseTo(1, 9);
    const along: Vec3 = [0, -0.1, 0.01];
    expect(Math.abs(n[0] * along[0] + n[1] * along[1] + n[2] * along[2])).toBeLessThan(1e-9);
  });

  it('is null for degenerate joints', () => {
    expect(palmNormal('r', { wrist: [0, 0, 0], middle: [0, 0, 0], index: [0, 0, 1], pinky: [0, 0, 0] })).toBeNull();
  });

  it('with curled finger tips: the resting plane through the wrist and the most curled tip, tilted at most 40°', () => {
    const flat = palmNormal('l', leftHanging);
    const tip: Vec3 = [0.27, 0.66, 0.01]; // 3 cm toward the palm, 14 cm along the hand
    const n = palmNormal('l', leftHanging, [[0.29, 0.66, 0.01], tip]);
    if (!flat || !n) throw new Error('no normal');
    const r: Vec3 = [tip[0] - leftHanging.wrist[0], tip[1] - leftHanging.wrist[1], tip[2] - leftHanging.wrist[2]];
    expect(Math.abs(r[0] * n[0] + r[1] * n[1] + r[2] * n[2])).toBeLessThan(1e-9); // the tip lies on the plane
    const tilt = Math.acos(flat[0] * n[0] + flat[1] * n[1] + flat[2] * n[2]);
    expect(tilt).toBeGreaterThan(0.15);
    expect(n[1]).toBeGreaterThan(0); // tilted toward the wrist (up the hanging arm)
    const fist = palmNormal('l', leftHanging, [[0.2, 0.72, 0.01]]);
    if (!fist) throw new Error('no normal');
    expect(Math.acos(flat[0] * fist[0] + flat[1] * fist[1] + flat[2] * fist[2])).toBeCloseTo((40 * Math.PI) / 180, 6);
    // Fingers bent back (toward the back of the hand) leave the palm plane as it is.
    const back = palmNormal('l', leftHanging, [[0.33, 0.66, 0.01]]);
    expect(back?.[0]).toBeCloseTo(flat[0], 9);
  });
});
