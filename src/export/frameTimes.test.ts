import { describe, expect, it } from 'vitest';
import { buildTimeMap } from '../cameras/timeRemap.ts';
import { Accumulator } from './accumulator.ts';
import { frameCount, frameSamples, frameTime, halton, jitterOffsets, prerollTimes, sceneTimeAt, shutterOffsets } from './frameTimes.ts';
import { fitSize, imageFileName, imageSize, renderSize, supersampleFor } from './image.ts';
import { QUALITY_PRESETS, samplesPerFrame, stillQuality } from './quality.ts';

const identity = buildTimeMap([]);

describe('frame-time math', () => {
  it('puts frame n at start + n/fps and counts frames in a range', () => {
    expect(frameTime(2, 30, 0)).toBe(2);
    expect(frameTime(2, 30, 15)).toBeCloseTo(2.5, 12);
    expect(frameCount(0, 10, 30)).toBe(300);
    expect(frameCount(0, 10.01, 30)).toBe(301);
    expect(frameCount(1, 1, 30)).toBe(0);
    expect(frameCount(0, 0.001, 24)).toBe(1);
  });

  it('centres shutter offsets on the frame time', () => {
    expect(shutterOffsets(1, 30, 0.5)).toEqual([0]);
    const four = shutterOffsets(4, 30, 0.5);
    expect(four).toHaveLength(4);
    expect(four.reduce((a, b) => a + b, 0)).toBeCloseTo(0, 12);
    expect(Math.max(...four) - Math.min(...four)).toBeCloseTo((0.5 * 0.75) / 30, 12);
  });

  it('jitters with a centred Halton sequence; one sample is not jittered', () => {
    expect(halton(1, 2)).toBe(0.5);
    expect(halton(2, 3)).toBeCloseTo(2 / 3, 12);
    expect(jitterOffsets(1)).toEqual([[0, 0]]);
    const eight = jitterOffsets(8);
    expect(eight).toHaveLength(8);
    for (const [x, y] of eight) {
      expect(x).toBeGreaterThanOrEqual(-0.5);
      expect(x).toBeLessThan(0.5);
      expect(y).toBeGreaterThanOrEqual(-0.5);
      expect(y).toBeLessThan(0.5);
    }
    expect(new Set(eight.map(([x, y]) => `${x},${y}`)).size).toBe(8);
  });

  it('samples a still at τ through the remap, each sample with its own jitter', () => {
    const slow = buildTimeMap([{ id: 'r', type: 'slowmo', start: 1, end: 2, speed: 0.5 }]);
    const t = sceneTimeAt(slow, 3, 10);
    const samples = frameSamples(slow, 10, 3, 30, 4, 0);
    expect(samples).toHaveLength(4);
    for (const s of samples) {
      expect(s.outTime).toBe(3);
      expect(s.sceneTime).toBe(t);
    }
    expect(samples[0]?.jitter).not.toEqual(samples[1]?.jitter);
    expect(sceneTimeAt(identity, 99, 10)).toBe(10);
  });

  it('spreads motion-blur samples over the shutter', () => {
    const samples = frameSamples(identity, 10, 2, 30, 4, 1);
    const times = samples.map((s) => s.sceneTime);
    expect(Math.min(...times)).toBeLessThan(2);
    expect(Math.max(...times)).toBeGreaterThan(2);
  });

  it('pre-rolls on the 30 Hz grid up to (not including) t, never before 0', () => {
    const times = prerollTimes(1, 0.2, 30);
    expect(times[0]).toBeCloseTo(0.8, 9);
    expect(times.at(-1)).toBeLessThan(1);
    expect(times).toHaveLength(6);
    expect(prerollTimes(0.05, 2, 30)).toEqual([0, 1 / 30]);
    expect(prerollTimes(0, 2, 30)).toEqual([]);
    for (const time of prerollTimes(5.013, 2, 30)) expect(Math.abs(time * 30 - Math.round(time * 30))).toBeLessThan(1e-6);
  });
});

describe('accumulator', () => {
  it('averages samples and rounds to bytes, deterministically', () => {
    const a = new Accumulator(1, 1);
    a.add([0, 10, 255, 255]);
    a.add([1, 20, 0, 255]);
    expect(Array.from(a.result())).toEqual([1, 15, 128, 255]);
    expect(a.samples).toBe(2);
    expect(() => a.add([1, 2, 3])).toThrow();
  });
});

describe('image sizes', () => {
  it('sizes presets in the camera frame', () => {
    expect(imageSize('1080p', 16 / 9, { width: 1000, height: 800 }, { width: 1, height: 1 }, 8192)).toEqual({ width: 1920, height: 1080 });
    expect(imageSize('4k', 16 / 9, { width: 1000, height: 800 }, { width: 1, height: 1 }, 8192)).toEqual({ width: 3840, height: 2160 });
    expect(imageSize('1080p', 9 / 16, { width: 1000, height: 800 }, { width: 1, height: 1 }, 8192)).toEqual({ width: 1080, height: 1920 });
    expect(imageSize('viewport', 16 / 9, { width: 1600, height: 1200 }, { width: 1, height: 1 }, 8192)).toEqual({ width: 1600, height: 900 });
    expect(imageSize('custom', 1, { width: 1, height: 1 }, { width: 800, height: 600 }, 8192)).toEqual({ width: 800, height: 600 });
  });

  it('keeps sizes within the GPU limit', () => {
    expect(imageSize('4k', 16 / 9, { width: 1, height: 1 }, { width: 1, height: 1 }, 2048)).toEqual({ width: 2048, height: 1152 });
    expect(fitSize({ width: 10000, height: 5000 }, 4096)).toEqual({ width: 4096, height: 2048 });
    expect(fitSize({ width: 2, height: 2 }, 4096)).toEqual({ width: 16, height: 16 });
  });

  it('supersamples within GPU and memory limits', () => {
    expect(supersampleFor({ width: 1920, height: 1080 }, 2, 16384)).toBe(2);
    expect(supersampleFor({ width: 3840, height: 2160 }, 2, 16384)).toBe(1.25);
    expect(supersampleFor({ width: 1920, height: 1080 }, 2, 2048)).toBe(1);
    expect(supersampleFor({ width: 640, height: 360 }, 1, 16384)).toBe(1);
    expect(renderSize({ width: 1920, height: 1080 }, 1.25)).toEqual({ width: 2400, height: 1350 });
  });

  it('names files after the project, time and size', () => {
    expect(imageFileName('My: scene', 3.256, { width: 1920, height: 1080 })).toBe('My scene 3.26s 1920x1080.png');
  });
});

describe('render quality', () => {
  it('stills use the quality without motion blur; 4K High keeps 8 samples (PERF10)', () => {
    expect(stillQuality().motionBlurSamples).toBe(0);
    expect(stillQuality('high').shadowMap).toBe(4096);
    expect(samplesPerFrame(stillQuality('high'), 1920, 1080)).toBe(8);
    expect(samplesPerFrame(stillQuality('high'), 3840, 2160)).toBe(8);
    expect(samplesPerFrame(stillQuality('draft'), 1920, 1080)).toBe(1);
    expect(samplesPerFrame(QUALITY_PRESETS.high, 1280, 720)).toBe(8);
    expect(QUALITY_PRESETS.draft.ao).toBe('off');
  });
});
