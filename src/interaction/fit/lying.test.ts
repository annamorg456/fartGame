// Follow-up #44: the lying length fit lifts the head only by what its support stands above it, bounds the slide, and
// reads an end measured right at the body with nothing rising there as a failed measurement (floors, bodies).
import { describe, expect, it } from 'vitest';
import { lyingFit, MAX_SHIFT } from './lying.ts';

const body = { crown: 0.75, shoulder: 0.5, heel: 0.95, thigh: 0.42, shin: 0.42, scale: 1 };

describe('lying length fit (follow-up #44)', () => {
  it('lifts the head by the support height less the clearance it already has', () => {
    const support = { surfaceY: 0, head: { room: 0.6, rise: 0.18 }, feet: { room: 1.2, rise: null }, width: 1.6 };
    expect(lyingFit(body, support).headLift).toBeCloseTo(0.18, 6);
    expect(lyingFit({ ...body, headClear: 0.05 }, support).headLift).toBeCloseTo(0.13, 6);
    // A head already above the pillow (lying on the side) does not float higher.
    expect(lyingFit({ ...body, headClear: 0.24 }, support).headLift).toBe(0);
  });

  it('slides at most MAX_SHIFT along the body', () => {
    const fit = lyingFit(body, { surfaceY: 0, head: { room: 0.2, rise: 0.6 }, feet: { room: 1.2, rise: null }, width: 0.6 });
    expect(fit.shift).toBeCloseTo(-MAX_SHIFT, 6);
  });

  it('treats an end right at the body with nothing rising as unmeasured, not as the end of the surface', () => {
    const fit = lyingFit(body, { surfaceY: 0, head: { room: 0.025, rise: null }, feet: { room: 0.025, rise: null }, width: 0.05 });
    expect(fit).toEqual({ shift: 0, head: 'free', headLift: 0, legs: 'free', ankle: null });
  });
});
