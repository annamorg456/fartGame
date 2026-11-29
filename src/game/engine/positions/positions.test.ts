import { describe, expect, it } from 'vitest';
import { DEFAULT_LOOK } from '../../core/save.ts';
import { bumpLift, bumpWeights } from './duvet.ts';
import { afterOf, leanPosition, LEAN_POSITIONS } from './index.ts';

describe('the lean runtime\'s session positions (W4)', () => {
  it('plays each position from its own beat library, per his body', () => {
    expect(leanPosition('floor_facesit').set({ ...DEFAULT_LOOK, body: 'built' })).toBe('session-built');
    expect(leanPosition('bed_facesit').set({ ...DEFAULT_LOOK, body: 'skinny' })).toBe('session-bed-skinny');
    expect(leanPosition('dutch_oven').set({ ...DEFAULT_LOOK, body: 'fit' })).toBe('session-dutch-fit');
    for (const [id, pos] of Object.entries(LEAN_POSITIONS)) expect(pos.id).toBe(id);
  });

  it('plays a position that has no library yet as the floor face-sit', () => {
    expect(leanPosition('gas_mask').id).toBe('floor_facesit');
  });

  it('picks free roam up where the set says, her activity one the lean free roam stages', () => {
    const bed = leanPosition('bed_facesit');
    expect(afterOf(bed, { duration: 2, after: { x: 0.8, z: 1.5, yaw: -80 }, afterActivity: 'bed_phone' })).toEqual({ at: { x: 0.8, z: 1.5, yaw: -80 }, activity: 'phone' });
    expect(afterOf(bed, undefined)).toEqual(bed.after);
    expect(afterOf(leanPosition('floor_facesit'), { duration: 2 })).toEqual({ at: { x: -4.3, z: 2.55, yaw: 180 }, activity: 'tv' });
    expect(afterOf(bed, { duration: 2, after: { x: 'no' }, afterActivity: 'juggling' })).toEqual(bed.after);
  });
});

describe('the dutch oven\'s duvet (W4)', () => {
  it('lifts the cloth round her hips only (a Gaussian on the floor plan)', () => {
    const at: [number, number, number] = [-0.4, 0.75, 3.2];
    const w = bumpWeights([-0.4, 0.8, 3.2, -0.4 + 0.17, 0.8, 3.2, -0.4, 0.5, 3.2 + 0.6, 1.5, 0.8, 3.2], at, 0.17);
    expect(w[0]).toBeCloseTo(1, 5);
    expect(w[1]).toBeCloseTo(Math.exp(-0.5), 3);
    expect(w[2]).toBe(0);
    expect(w[3]).toBe(0);
  });

  it('swells with a fart (the studio\'s envelope: up in 0.3 s, held, down in 1.5 s), bigger ones more, never past its cap', () => {
    expect(bumpLift([], 0.14)).toBe(0);
    expect(bumpLift([{ age: 0, size: 1 }], 0.14)).toBe(0);
    expect(bumpLift([{ age: 0.4, size: 1 }], 0.14)).toBeCloseTo(0.14, 5);
    expect(bumpLift([{ age: 0.4, size: 2 }], 0.14)).toBeGreaterThan(0.14);
    expect(bumpLift([{ age: 1.4, size: 1 }], 0.14)).toBeLessThan(0.14);
    expect(bumpLift([{ age: 3, size: 1 }], 0.14)).toBe(0);
    expect(bumpLift([{ age: 0.4, size: 4 }, { age: 0.5, size: 4 }, { age: 0.6, size: 4 }], 0.14)).toBeCloseTo(0.14 * 2.2, 5);
  });
});
