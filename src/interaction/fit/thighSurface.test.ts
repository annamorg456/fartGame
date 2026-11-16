// Follow-up #44: the morphed top of a level thigh (seated laps, a kneeling body's raised knee) above its hip–knee line.
import { describe, expect, it } from 'vitest';
import { THIGH_HALF_WIDTH, thighIsLevel, thighSurfaceAt, thighTop } from './thighSurface.ts';
import type { Vec3 } from './support.ts';

const hip: Vec3 = [0.09, 0.5, 0];
const knee: Vec3 = [0.09, 0.5, 0.42];

describe('thighTop', () => {
  it('sits about 1.5 radii over the line at 40% for a base body, more than the capsule radius for every body', () => {
    expect(thighTop(0.4, 0.077, 1)).toBeCloseTo(0.5 * 0.077 + 0.075, 9);
    for (const r of [0.051, 0.066, 0.081, 0.113]) expect(thighTop(0.4, r, 1)).toBeGreaterThan(r);
  });

  it('falls off toward the hip crease and the knee', () => {
    const mid = thighTop(0.4, 0.077, 1);
    expect(thighTop(0.1, 0.077, 1)).toBeLessThan(mid);
    expect(thighTop(1, 0.077, 1)).toBeCloseTo(mid * 0.42, 9);
    expect(thighTop(0.7, 0.077, 1)).toBeCloseTo(mid * (0.91 + 0.66) / 2, 9);
    expect(thighTop(-1, 0.077, 1)).toBe(thighTop(0.1, 0.077, 1));
  });

  it('scales with the body', () => {
    expect(thighTop(0.4, 0.077 * 1.1, 1.1)).toBeCloseTo(thighTop(0.4, 0.077, 1) * 1.1, 9);
  });
});

describe('thighSurfaceAt', () => {
  it('over the middle of the thigh: its top, the normal straight up', () => {
    const p = thighSurfaceAt(hip, knee, 0.077, 1, 0.09, 0.168);
    expect(p).not.toBeNull();
    expect(p?.k).toBeCloseTo(0.4, 9);
    expect(p?.y).toBeCloseTo(0.5 + thighTop(0.4, 0.077, 1), 9);
    expect(p?.normal[1]).toBeCloseTo(1, 9);
  });

  it('lower toward the sides, the normal leaning outward, none beside the thigh or past the knee', () => {
    const width = THIGH_HALF_WIDTH * 0.077;
    const outer = thighSurfaceAt(hip, knee, 0.077, 1, 0.09 + 0.6 * width, 0.168);
    const mid = thighSurfaceAt(hip, knee, 0.077, 1, 0.09, 0.168);
    expect(outer!.y).toBeLessThan(mid!.y);
    expect(outer!.normal[0]).toBeGreaterThan(0.1); // toward +x, the side it is on
    expect(thighSurfaceAt(hip, knee, 0.077, 1, 0.09 + width + 0.001, 0.168)).toBeNull();
    expect(thighSurfaceAt(hip, knee, 0.077, 1, 0.09, 0.42 * 1.12)).toBeNull();
    expect(thighSurfaceAt(hip, knee, 0.077, 1, 0.09, -0.02)).toBeNull();
  });

  it('follows a sloping thigh along its line', () => {
    const raised: Vec3 = [0.09, 0.62, 0.4];
    const p = thighSurfaceAt(hip, raised, 0.077, 1, 0.09, 0.2);
    expect(p?.y).toBeCloseTo(0.5 + 0.12 * 0.5 + thighTop(0.5, 0.077, 1), 9);
  });
});

describe('thighIsLevel', () => {
  it('a seated or raised-knee thigh is level, a standing one is not', () => {
    expect(thighIsLevel(hip, knee)).toBe(true);
    expect(thighIsLevel(hip, [0.09, 0.7, 0.36])).toBe(true);
    expect(thighIsLevel([0.09, 0.9, 0], [0.09, 0.48, 0.03])).toBe(false);
  });
});
