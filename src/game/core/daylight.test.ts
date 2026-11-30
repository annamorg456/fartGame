import { describe, expect, it } from 'vitest';
import { DAY } from './clock.ts';
import { CHANGES, held, lightAt, mainPeriod, periodsOf } from './daylight.ts';

describe('the house\'s light through the day', () => {
  const main = (h: number): string => mainPeriod(lightAt(h * 60));
  it('is the night, the day, the evening and the night again', () => {
    expect([3, 5, 8, 12, 16, 18.5, 21, 23.5].map(main)).toEqual(['night', 'night', 'day', 'day', 'day', 'evening', 'night', 'night']);
  });
  it('is the same every day', () => {
    expect(lightAt(18 * 60 + 5 * DAY)).toEqual(lightAt(18 * 60));
  });
  it('never jumps from one minute to the next', () => {
    const share = (time: number): Record<string, number> => {
      const l = lightAt(time);
      const out: Record<string, number> = { night: 0, evening: 0, day: 0 };
      out[l.from] = out[l.from]! + 1 - l.mix;
      out[l.to] = out[l.to]! + l.mix;
      return out;
    };
    for (let m = 0; m < DAY; m++) {
      const a = share(m);
      const b = share(m + 1);
      for (const p of ['night', 'evening', 'day']) expect(Math.abs(a[p]! - b[p]!), `${p} at ${m}`).toBeLessThan(0.03);
    }
  });
  it('asks for two bakes only while it changes', () => {
    expect(periodsOf(lightAt(12 * 60))).toEqual(['day']);
    expect(periodsOf(lightAt(17 * 60))).toEqual(['day', 'evening']);
    expect(CHANGES.every((c, i) => i === 0 || c.start >= CHANGES[i - 1]!.end)).toBe(true);
  });
  it('holds a look picked in the settings', () => {
    for (const p of ['night', 'evening', 'day'] as const) expect(lightAt(12 * 60, p)).toEqual(held(p));
  });
});
