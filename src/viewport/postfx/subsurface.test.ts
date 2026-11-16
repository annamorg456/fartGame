import { describe, expect, it } from 'vitest';
import { SKIN_PROFILE, SSS_TAPS, subsurfaceKernel } from './subsurface.ts';

describe('skin subsurface kernel (SPEC §39.1)', () => {
  const kernel = subsurfaceKernel();

  it('has one tap per offset, symmetric, from −1 to 1', () => {
    expect(kernel.taps).toHaveLength(SSS_TAPS);
    expect(kernel.taps[0]![3]).toBeCloseTo(-1);
    expect(kernel.taps[SSS_TAPS - 1]![3]).toBeCloseTo(1);
    for (let i = 0; i < SSS_TAPS; i++) {
      const a = kernel.taps[i]!;
      const b = kernel.taps[SSS_TAPS - 1 - i]!;
      expect(a[3]).toBeCloseTo(-b[3]);
      for (let c = 0; c < 3; c++) expect(a[c]).toBeCloseTo(b[c]!);
    }
  });

  it('normalizes every channel (no energy gain or loss)', () => {
    for (let c = 0; c < 3; c++) expect(kernel.taps.reduce((sum, t) => sum + t[c]!, 0)).toBeCloseTo(1, 6);
  });

  it('scatters red widest and blue least', () => {
    expect(SKIN_PROFILE[0]!.sigma).toBeGreaterThan(SKIN_PROFILE[2]!.sigma);
    expect(SKIN_PROFILE[0]!.share).toBeGreaterThan(SKIN_PROFILE[2]!.share);
    expect(kernel.center[0]).toBeLessThan(kernel.center[1]);
    expect(kernel.center[1]).toBeLessThan(kernel.center[2]);
    expect(kernel.center[2]).toBeLessThanOrEqual(1);
  });
});
