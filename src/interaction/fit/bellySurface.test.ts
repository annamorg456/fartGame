// Follow-up #44: the top of a body lying on its back, from the hips to the lower chest (hands resting on the belly).
import { describe, expect, it } from 'vitest';
import { BELLY_HALF_WIDTH, BELLY_SPAN, bellySurfaceAt } from './bellySurface.ts';
import type { Vec3 } from './support.ts';

// Lying along +z, the head toward +z, the joint line 0.1 m over the mattress.
const pelvis: Vec3 = [0, 0.1, 0];
const neck: Vec3 = [0, 0.1, 0.5];

describe('bellySurfaceAt', () => {
  it('lies one abdomen radius over the pelvis → neck line on the middle of the belly', () => {
    const p = bellySurfaceAt(pelvis, neck, 0.179, 0, 0.15);
    expect(p?.y).toBeCloseTo(0.1 + 0.179, 9);
    expect(p?.normal[1]).toBeCloseTo(1, 9);
    expect(p?.k).toBeCloseTo(0.3, 9);
  });

  it('stays nearly as high 7 cm to the side, the normal leaning out, and ends beside the body', () => {
    const r = 0.12;
    const side = bellySurfaceAt(pelvis, neck, r, 0.07, 0.15);
    expect(side!.y).toBeGreaterThan(0.1 + 0.85 * r);
    expect(side!.normal[0]).toBeGreaterThan(0);
    expect(bellySurfaceAt(pelvis, neck, r, BELLY_HALF_WIDTH * r + 0.001, 0.15)).toBeNull();
  });

  it('covers the hips to the lower chest only', () => {
    expect(bellySurfaceAt(pelvis, neck, 0.12, 0, 0.5 * (BELLY_SPAN[1] + 0.02))).toBeNull();
    expect(bellySurfaceAt(pelvis, neck, 0.12, 0, -0.02)).toBeNull();
    expect(bellySurfaceAt(pelvis, neck, 0.12, 0, 0.5 * BELLY_SPAN[1] - 0.001)).not.toBeNull();
  });
});
