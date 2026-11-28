import { describe, expect, it } from 'vitest';
import { POSITION_LABEL, type PositionId } from '../contracts.ts';
import { rand } from '../random.ts';
import { POSITIONS } from '../stink.ts';
import { sessionStats, simulateSession, STINK_POSITION } from './session.ts';

const base = { tolerance: 'average' as const, position: 'floor_facesit' as const, gas: [70], food: 'beans' as const, skill: 'good' as const };

describe('the session simulator', () => {
  it('maps every contract position onto the stink table', () => {
    for (const p of Object.keys(POSITION_LABEL) as PositionId[]) expect(POSITIONS[STINK_POSITION[p]]).toBeDefined();
  });
  it('is deterministic for a seed and ends every session', () => {
    expect(simulateSession(base, rand(4))).toEqual(simulateSession(base, rand(4)));
    for (let i = 0; i < 50; i++) {
      const s = simulateSession(base, rand(i));
      expect(s.seconds).toBeGreaterThan(0);
      expect(s.farts).toBeGreaterThan(0);
    }
  });
  it('faints a weaker nose sooner and a stronger one later', () => {
    const glass = sessionStats({ ...base, tolerance: 'glass' }, 200, 2);
    const iron = sessionStats({ ...base, tolerance: 'iron', gas: [100, 100] }, 200, 2);
    expect(glass.medianFarts).toBeLessThan(iron.medianFarts);
    expect(glass.medianSeconds).toBeLessThan(iron.medianSeconds);
  });
  it('lands a session at Average in one to three minutes (the LC balance, S3.5)', () => {
    const avg = sessionStats(base, 300, 8);
    expect(avg.faintRate).toBeGreaterThan(0.9);
    expect(avg.medianSeconds).toBeGreaterThan(45);
    expect(avg.medianSeconds).toBeLessThan(180);
    const casual = sessionStats({ ...base, skill: 'casual' }, 300, 8);
    expect(casual.medianSeconds).toBeLessThan(180);
  });
  it('lets him survive when she has too little gas', () => {
    expect(sessionStats({ ...base, gas: [20] }, 200, 3).faintRate).toBeLessThan(0.2);
  });
  it('a sharper player hits more DEADLY ones', () => {
    expect(sessionStats({ ...base, skill: 'sharp' }, 300, 5).deadlyShare).toBeGreaterThan(sessionStats({ ...base, skill: 'casual' }, 300, 5).deadlyShare);
  });
  it('the balance knobs move the length the way they should', () => {
    const now = sessionStats(base, 200, 6);
    const softer = sessionStats({ ...base, stinkScale: 0.4, gasScale: 0.5 }, 200, 6);
    expect(softer.medianSeconds).toBeGreaterThan(now.medianSeconds);
    // A full tank, so the softer box still finishes him (the LC balance already softened the build-up).
    const box = sessionStats({ ...base, position: 'fart_box', gas: [100] }, 200, 7);
    const boxSoft = sessionStats({ ...base, position: 'fart_box', gas: [100], buildScale: 0.5 }, 200, 7);
    expect(boxSoft.medianSeconds).toBeGreaterThan(box.medianSeconds);
  });
});
