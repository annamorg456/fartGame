import { describe, expect, it } from 'vitest';
import { BEAT_OF, coughNod, reactionPlan } from './reaction.ts';

describe('cough and gag on top of the baked reaction (GAME_FEEDBACK 6)', () => {
  it('a deadly one coughs (no gag), a high meter gags and coughs, a mild answer stays as baked', () => {
    const sounds = (p: ReturnType<typeof reactionPlan>): string[] => [...new Set(p?.voices.map((v) => v.sound) ?? [])].sort();
    expect(sounds(reactionPlan('cough', 2.3))).toEqual(['lib.cough_m']);
    expect(sounds(reactionPlan('gag', 2.3))).toEqual(['lib.cough_m', 'lib.gag_m']);
    expect(sounds(reactionPlan('tapout', 2.3))).toEqual(['lib.cough_m', 'lib.gag_m']);
    for (const a of ['none', 'sniff', 'enjoy', 'protest'] as const) expect(reactionPlan(a, 2.3)).toBeNull();
  });

  it('he sniffs first: everything comes after the sniff', () => {
    for (const a of ['cough', 'gag', 'tapout'] as const) for (const v of reactionPlan(a, 2.9)!.voices) expect(v.t).toBeGreaterThan(2.9 + 0.8);
  });

  it('every answer has a baked beat, and the nod is bounded and over soon', () => {
    expect(Object.values(BEAT_OF).every((b) => b >= 0 && b <= 5)).toBe(true);
    for (let t = 0; t < 4; t += 0.01) expect(coughNod(t, [1])).toBeLessThanOrEqual(1);
    expect(coughNod(0.9, [1])).toBe(0);
    expect(coughNod(1.2, [1])).toBeGreaterThan(0.5);
    expect(coughNod(2, [1])).toBe(0);
  });
});
