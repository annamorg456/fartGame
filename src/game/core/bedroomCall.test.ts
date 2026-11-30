import { describe, expect, it } from 'vitest';
import { bedPrompt } from './bedtime.ts';
import { BEDROOM_SESSIONS, bedroomPrompt, canCome, NAP_GAS, NAP_MAX, NAP_MIN, napOver, napPosition } from './bedroomCall.ts';
import { DEFAULT_LOOK, newSave } from './save.ts';
import type { FoodId } from './types.ts';
import { rand } from './random.ts';

const at = (h: number): number => 2 * 1440 + h * 60;

describe('calling Sophie to the bedroom', () => {
  it('is there at any hour: calling anywhere in the room, lying down beside the bed outside its own hours', () => {
    for (let h = 0; h < 24; h++) {
      expect(bedroomPrompt(true, 2.4, 3.0, at(h))?.place).toBe('call');
      // Beside the bed exactly one of the two prompts shows: the bed's own (night, lazy morning) or lying down.
      const own = bedPrompt(-0.25, 1.75, at(h));
      const lie = bedroomPrompt(true, -0.25, 1.75, at(h));
      expect(!!own).toBe(!lie);
      if (lie) expect(lie).toEqual({ place: 'lie', label: 'Lie down' });
    }
    expect(bedroomPrompt(false, 2.4, 3.0, at(15))).toBeNull();
  });

  it('she comes with a little gas and an all right mood', () => {
    expect(canCome({ gas: 20, mood: 25 })).toBe(true);
    expect(canCome({ gas: 10, mood: 80 })).toBe(false);
    expect(canCome({ gas: 90, mood: 10 })).toBe(false);
  });

  it('offers the bedroom\'s sessions, Sophie only', () => {
    expect(BEDROOM_SESSIONS.map((s) => s.id)).toEqual(['bed_facesit', 'real_sit', 'dutch_oven', 'all_fours', 'fart_box']);
    for (const s of BEDROOM_SESSIONS) expect(s.request.girls).toEqual(['sophie']);
  });

  it('a nap ends when she has gas: short when she has it, with snacks from the fridge when she has not', () => {
    const save = (gas: number, fridge: FoodId[]) => {
      const s = newSave({ him: DEFAULT_LOOK, tolerance: 'average', dress: 'dressed', seed: 5 });
      return { ...s, fridge, girls: { ...s.girls, sophie: { ...s.girls.sophie, gas, mood: 60, digesting: [] } } };
    };
    const full = napOver(save(90, ['beans']));
    expect(full.minutes).toBe(NAP_MIN);
    expect(full.snacks).toBe(0);
    expect(full.save.fridge).toContain('beans');
    const hungry = napOver(save(5, ['eggs', 'beans', 'shake']));
    expect(hungry.snacks).toBeGreaterThan(0);
    expect(hungry.minutes).toBeLessThanOrEqual(NAP_MAX);
    expect(hungry.save.girls.sophie.gas).toBeGreaterThanOrEqual(NAP_GAS - 15);
    expect(canCome(hungry.save.girls.sophie)).toBe(true);
    expect(hungry.save.stats.fed).toBe(0);
    const nothing = napOver(save(0, []));
    expect(nothing.snacks).toBeLessThanOrEqual(2);
    expect(nothing.minutes).toBeLessThanOrEqual(NAP_MAX);
  });

  it('wakes him differently each time', () => {
    const r = rand(4);
    let last: ReturnType<typeof napPosition> | null = null;
    for (let i = 0; i < 40; i++) {
      const p = napPosition(last, r);
      expect(p).not.toBe(last);
      last = p;
    }
  });
});
