import { describe, expect, it } from 'vitest';
import { reachScore } from './interact.ts';

const deg = (d: number): number => (d * Math.PI) / 180;

describe('what E means (the fridge beside the stove)', () => {
  it('at the fridge, facing it, the fridge wins over her at the stove a little nearer', () => {
    const p = { x: -7.0, z: -3.6, yaw: deg(200) };
    const fridge = { x: -7.42, z: -4.25 };
    const her = { x: -6.74, z: -4.3 };
    expect(Math.hypot(her.x - p.x, her.z - p.z)).toBeLessThan(Math.hypot(fridge.x - p.x, fridge.z - p.z));
    expect(reachScore(p, fridge)).toBeLessThan(reachScore(p, her));
  });

  it('beside her, facing her, she wins over the fridge behind', () => {
    const her = { x: -6.74, z: -4.3 };
    const p = { x: her.x + 0.5, z: her.z + 0.4, yaw: deg(-125) };
    expect(reachScore(p, her)).toBeLessThan(reachScore(p, { x: -7.42, z: -4.25 }));
  });

  it('weighs the angle: the same distance behind him counts double at 90 degrees, triple behind', () => {
    const p = { x: 0, z: 0, yaw: 0 };
    expect(reachScore(p, { x: 0, z: 1 })).toBeCloseTo(1);
    expect(reachScore(p, { x: 1, z: 0 })).toBeCloseTo(2);
    expect(reachScore(p, { x: 0, z: -1 })).toBeCloseTo(3);
  });
});
