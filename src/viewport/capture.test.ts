import { describe, expect, it } from 'vitest';
import { captureViewport, coverCrop, registerCapturer } from './capture.ts';

describe('coverCrop', () => {
  it('crops the sides of a wide image', () => {
    expect(coverCrop(2000, 900, 16 / 9)).toEqual({ x: 200, y: 0, width: 1600, height: 900 });
  });
  it('crops top and bottom of a tall image', () => {
    expect(coverCrop(1600, 1200, 16 / 9)).toEqual({ x: 0, y: 150, width: 1600, height: 900 });
  });
  it('keeps degenerate sizes sane', () => {
    expect(coverCrop(0, 100, 1)).toEqual({ x: 0, y: 0, width: 0, height: 100 });
  });
});

describe('captureViewport', () => {
  it('resolves null without a viewport, and uses the registered capturer', async () => {
    expect(await captureViewport()).toBeNull();
    const blob = new Blob(['x']);
    const off = registerCapturer(async (o) => (o.width === 384 && o.height === 216 ? blob : null));
    expect(await captureViewport()).toBe(blob);
    off();
    expect(await captureViewport()).toBeNull();
  });
});
