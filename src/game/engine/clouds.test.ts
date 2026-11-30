// The fart smoke's rules (engine/clouds.ts; the user, 2026-11-30: green, sometimes brown for a deadly one, and a trail
// that keeps rising from her hips).
import { type Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { BROWN_SHARE, Clouds, fartTint, STINK_HIPS, stinkStrength, WISP_EVERY } from './clouds.ts';

const KINDS = ['puff', 'long', 'deadly', 'silent', 'sputter', 'squeak', 'wet'];

describe('the smoke\'s colour', () => {
  it('is green for every kind (green over red, far over blue), never near white', () => {
    for (const kind of [...KINDS, 'something else']) {
      const [r, g, b] = fartTint(kind, 0.99);
      expect(g, kind).toBeGreaterThanOrEqual(r);
      expect(g - b, kind).toBeGreaterThan(0.25);
      expect(Math.max(r, g, b), kind).toBeLessThan(0.75);
    }
  });

  it('is brown for some of the deadly ones only', () => {
    const [r, g, b] = fartTint('deadly', BROWN_SHARE - 0.01);
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
    expect(fartTint('deadly', BROWN_SHARE)).not.toEqual([r, g, b]);
    expect(fartTint('puff', 0)).toEqual(fartTint('puff', 0.9));
  });
});

describe('her stinky hips', () => {
  it('keeps smelling for a while, thinning out over the second half', () => {
    expect(stinkStrength(STINK_HIPS, STINK_HIPS)).toBe(1);
    expect(stinkStrength(STINK_HIPS / 2, STINK_HIPS)).toBe(1);
    expect(stinkStrength(STINK_HIPS / 4, STINK_HIPS)).toBeCloseTo(0.5, 5);
    expect(stinkStrength(0, STINK_HIPS)).toBe(0);
  });

  it('rises from wherever her hips are, one smell per girl, and stops', () => {
    const clouds = new Clouds();
    let asked = 0;
    const source = (at: Vector3, back: Vector3): boolean => {
      asked++;
      at.set(asked, 0.9, 0);
      back.set(0, 0, 1);
      return true;
    };
    clouds.stink('sophie', source, 'puff', 2);
    clouds.stink('sophie', source, 'deadly', 2);
    expect(clouds.stinking).toBe(1);
    for (let t = 0; t < 1; t += 1 / 60) clouds.update(1 / 60);
    expect(asked).toBeGreaterThan(0.4 / WISP_EVERY / 2);
    for (let t = 0; t < 1.2; t += 1 / 60) clouds.update(1 / 60);
    expect(clouds.stinking).toBe(0);
    const before = asked;
    clouds.update(1);
    expect(asked).toBe(before);
  });

  it('ends with the clouds cleared', () => {
    const clouds = new Clouds();
    clouds.stink('maya', () => true, 'puff');
    clouds.clear();
    expect(clouds.stinking).toBe(0);
  });
});
