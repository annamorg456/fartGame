import { describe, expect, it } from 'vitest';
import { girlShift } from './girlFit.ts';

describe('girlShift', () => {
  it('leaves Sophie and Kiki where the parts were baked', () => {
    for (const g of ['sophie', 'kiki']) expect(girlShift(g, 'couch_sit', 'dressed')).toEqual({ up: 0, ahead: 0 });
  });
  it('lifts Elena off his face at every dress level', () => {
    expect(girlShift('elena', 'couch_sit', 'bare').up).toBeGreaterThan(0.01);
    expect(girlShift('elena', 'behind_chair', 'underwear').ahead).toBeGreaterThan(0.01);
  });
  it('lifts Maya only in her sweatpants', () => {
    expect(girlShift('maya', 'bed_facesit', 'dressed').up).toBeGreaterThan(0.01);
    expect(girlShift('maya', 'bed_facesit', 'underwear').up).toBe(0);
  });
});
