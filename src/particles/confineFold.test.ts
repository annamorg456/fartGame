// §49.2 (follow-up #45): under a blanket, the leak above its default leaves at the cover edge (the fold near the
// heads); at the default leak and in containers every wisp leaves as before (confine.ts).
import { describe, expect, it } from 'vitest';
import { confinePoint, type ConfineVolume, foldPoint, leaksAtFold } from './confine.ts';

const nx = 4;
const nz = 4;
const volume: ConfineVolume = {
  field: { data: new Float32Array(nx * nz).fill(0.2), nx, nz, x0: -0.8, z0: -1, dx: 0.4, dz: 0.5 }, top: 0.54, thickness: 0.03,
  minX: -0.8, maxX: 0.8, minZ: -0.36, maxZ: 1, leak: 0.1,
};
// Her hips on the right half: the nearest hem is the right side (−X).
const origin: [number, number, number] = [-0.38, 0.62, 0];

describe('leak wisps at the cover edge', () => {
  it('keeps every wisp at the hems at the default leak (identity)', () => {
    for (const hash of [0, 0.03, 0.06, 0.0999]) {
      expect(leaksAtFold(volume, hash)).toBe(false);
      const w = confinePoint(volume, origin, origin, 0.4, hash);
      expect(w.position[0]).toBeLessThan(volume.minX);
    }
  });

  it('sends the share above the default out at the fold, with the default share still at the hems', () => {
    const leaky = { ...volume, leak: 0.4 };
    const hem = confinePoint(leaky, origin, origin, 0.4, 0.05);
    expect(hem.position[0]).toBeLessThan(leaky.minX);
    const fold = confinePoint(leaky, origin, origin, 0.4, 0.25);
    expect(fold.position[0]).toBeCloseTo(origin[0], 6);
    expect(fold.position[2]).toBeCloseTo(leaky.minZ - (leaky.thickness + 0.04), 6);
    expect(fold.position[1]).toBeCloseTo(leaky.top + 0.2, 6);
    expect(fold.alpha).toBeLessThan(1);
    expect(fold.size).toBeCloseTo(0.2, 6);
    // Not a wisp at all past the leak share.
    expect(confinePoint(leaky, origin, origin, 0.4, 0.5).position[2]).toBeGreaterThan(leaky.minZ);
  });

  it('never applies in containers', () => {
    const box: ConfineVolume = { ...volume, field: null, ceiling: 0.3, leak: 0.5 };
    expect(leaksAtFold(box, 0.3)).toBe(false);
    expect(leaksAtFold({ ...volume, leak: 0.5, leaks: [[0, 0.7, 0]] }, 0.3)).toBe(false);
    expect(foldPoint({ ...volume, field: null }, [2, 0, 0])[0]).toBe(volume.maxX);
  });
});
