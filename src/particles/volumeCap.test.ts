import { describe, expect, it } from 'vitest';
import { presetValues } from './presets.ts';
import { shapeParams } from './shape.ts';
import { capCloud, CLOUD_PUFF_CAP, cloudVolume, volumeLimit } from './volumeCap.ts';

const big = presetValues('big-cloud');
const puff = presetValues('fart-puff');

describe('cloud volume cap (QR12)', () => {
  it('measures size × push × linger relative to the preset', () => {
    expect(cloudVolume({})).toBe(1);
    expect(cloudVolume({ size: 1.3, strength: 1.4, linger: 1.6 })).toBeCloseTo(1.3 * 1.2 * 1.6);
    expect(cloudVolume({ strength: 0 })).toBe(0.5);
  });

  it('caps the living-room big cloud and lands exactly on the limit', () => {
    if (!big) throw new Error('no big cloud preset');
    const cap = capCloud(big.params, { size: 1.3, strength: 1.4, linger: 1.6 });
    expect(cap.capped).toBe(true);
    expect(cap.limit).toBeCloseTo(CLOUD_PUFF_CAP / big.params.sizeEnd);
    expect(cloudVolume(cap)).toBeCloseTo(cap.limit, 6);
    // Every factor stays at or above its preset value and below the asked one.
    expect(cap.size).toBeGreaterThanOrEqual(1);
    expect(cap.size).toBeLessThan(1.3);
    expect(cap.linger).toBeLessThan(1.6);
    expect(cap.strength).toBeGreaterThanOrEqual(1);
  });

  it('leaves neutral and small clouds alone, and never caps stink lines or fog', () => {
    if (!big || !puff) throw new Error('missing presets');
    expect(capCloud(big.params, {}).capped).toBe(false);
    expect(capCloud(puff.params, { size: 2, linger: 2 }).capped).toBe(false);
    expect(volumeLimit({ effect: 'stinkLines', sizeEnd: 5 })).toBe(Infinity);
    expect(volumeLimit({ effect: 'fog', sizeEnd: 4 })).toBe(Infinity);
  });

  it('only shrinks the factors above 1', () => {
    if (!big) throw new Error('no big cloud preset');
    const cap = capCloud(big.params, { size: 3, strength: 0.5, linger: 0.8 });
    expect(cap.capped).toBe(true);
    expect(cap.strength).toBe(0.5);
    expect(cap.linger).toBe(0.8);
    expect(cloudVolume(cap)).toBeCloseTo(cap.limit, 6);
  });

  it('applies through shapeParams (the engine size follows the cap)', () => {
    if (!big) throw new Error('no big cloud preset');
    const shaped = shapeParams(big, undefined, { size: 4 });
    expect(shaped.sizeScale).toBeCloseTo(CLOUD_PUFF_CAP / big.params.sizeEnd, 6);
    expect(shapeParams(big, undefined, { size: 1.2 }).sizeScale).toBe(1.2);
  });
});
