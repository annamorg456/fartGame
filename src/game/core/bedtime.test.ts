import { describe, expect, it } from 'vitest';
import { BED_GAS, bedMoment, bedOffer, bedPrompt, bedReady, nearBed } from './bedtime.ts';

const at = (h: number, m = 0, day = 2): number => day * 1440 + h * 60 + m;

describe('bedtime in free roam (W4)', () => {
  it('knows the night (20:00 to 02:00, over midnight) and the lazy morning (06:00 to 10:00)', () => {
    expect(bedMoment(at(19, 59))).toBeNull();
    expect(bedMoment(at(20))).toBe('night');
    expect(bedMoment(at(23, 30))).toBe('night');
    expect(bedMoment(at(1, 59))).toBe('night');
    expect(bedMoment(at(2))).toBeNull();
    expect(bedMoment(at(6))).toBe('morning');
    expect(bedMoment(at(9, 59))).toBe('morning');
    expect(bedMoment(at(10))).toBeNull();
    expect(bedMoment(at(14))).toBeNull();
  });

  it('offers the bed only beside it (his side, the far side, the foot), not across the room', () => {
    expect(nearBed(-0.25, 1.75)).toBe(true);
    expect(nearBed(-0.25, 4.15)).toBe(true);
    expect(nearBed(1.12, 2.95)).toBe(true);
    expect(nearBed(2.4, 3.0)).toBe(false);
    expect(nearBed(-3.3, 1.7)).toBe(false);
    expect(bedPrompt(-0.25, 1.75, at(22))?.label).toBe('Go to bed');
    expect(bedPrompt(-0.25, 1.75, at(7))?.label).toBe('Stay in bed a little longer');
    expect(bedPrompt(-0.25, 1.75, at(15))).toBeNull();
    expect(bedPrompt(2.4, 3.0, at(22))).toBeNull();
  });

  it('her offer: the face-sit or the duvet at night, the duvet in the morning, a polite no without gas', () => {
    expect(bedReady({ gas: BED_GAS, mood: 60 })).toBe(true);
    expect(bedReady({ gas: BED_GAS - 1, mood: 60 })).toBe(false);
    expect(bedReady({ gas: 90, mood: 20 })).toBe(false);
    const night = bedOffer('night', true);
    expect(night.choices.map((c) => c.id)).toEqual(['bed_facesit', 'dutch_oven', 'no']);
    expect(night.line).toBe('ask_bedtime');
    const morning = bedOffer('morning', true);
    expect(morning.choices.map((c) => c.id)).toEqual(['dutch_oven', 'no']);
    for (const m of ['night', 'morning'] as const) {
      const empty = bedOffer(m, false);
      expect(empty.choices.map((c) => c.id)).toEqual(['no']);
      expect(empty.fallback.length).toBeGreaterThan(10);
    }
  });
});
