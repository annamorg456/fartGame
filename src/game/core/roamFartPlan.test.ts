// How she farts in free roam (core/roamFartPlan.ts): varied, only the ways she has, never the same one twice running; most
// of them announced, a sneaky one never.
import { describe, expect, it } from 'vitest';
import { rand } from './random.ts';
import { type FartWay, pickWay, planFart } from './roamFartPlan.ts';

const all = (): boolean => true;

describe('the ways she farts', () => {
  it('seated: mostly the leg lift, sometimes she gets up; standing: never a seated way', () => {
    const r = rand(5);
    const seen = new Map<FartWay, number>();
    let last: FartWay | null = null;
    for (let i = 0; i < 400; i++) {
      const w = pickWay(true, all, last, r);
      expect(w).not.toBe(last);
      seen.set(w, (seen.get(w) ?? 0) + 1);
      last = w;
    }
    expect([...seen.keys()].sort()).toEqual(['lift', 'sneaky', 'stand', 'strain']);
    expect(seen.get('lift')!).toBeGreaterThan(seen.get('stand')!);
    for (let i = 0; i < 100; i++) expect(['hips', 'lift', 'strain', 'tiptoe', 'still']).toContain(pickWay(false, all, null, r));
  });

  it('without the baked gestures she gets up, or farts where she stands', () => {
    const r = rand(9);
    for (let i = 0; i < 30; i++) {
      expect(pickWay(true, () => false, 'stand', r)).toBe('stand');
      expect(pickWay(false, () => false, 'still', r)).toBe('still');
    }
  });

  it('announces most of them, the tummy with a longer wait, never a sneaky one', () => {
    const r = rand(31);
    let said = 0;
    for (let i = 0; i < 500; i++) {
      const p = planFart(i % 2 === 0, all, null, r);
      if (p.way === 'sneaky') expect(p.warning).toBe('none');
      if (p.warning === 'none') expect(p.wait).toBe(0);
      else said++;
      if (p.warning === 'sorry') expect(p.wait).toBeLessThan(3);
      if (p.warning === 'tummy') expect(p.wait).toBeGreaterThan(4);
      if (p.second !== null) expect(p.second).toBeLessThan(p.wait);
    }
    expect(said / 500).toBeGreaterThan(0.5);
    expect(said / 500).toBeLessThan(0.85);
  });
});
