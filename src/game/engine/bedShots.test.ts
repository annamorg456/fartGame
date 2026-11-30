import { describe, expect, it } from 'vitest';
import { askNow, type EscalationCtx, questionsFor } from '../core/escalation.ts';
import type { PositionId, SessionView } from '../core/contracts.ts';
import { BED_LOOKS, BED_SHOTS, lensAt } from './bedShots.ts';
import { frameAt, gridNormals } from './positions/duvetTrack.ts';

const view = (position: PositionId, o: Partial<SessionView> = {}): SessionView => ({
  situation: 'bedtime', position, mode: 'faint', girls: [{ id: 'sophie', gas: 60, mood: 70 }], meter: 30, farts: 4, seconds: 60, asked: [], ...o,
});
const locked: EscalationCtx = { available: [], unlocked: () => false };

describe('bedtime: the cameras', () => {
  it('cuts in order and keeps every lens out of the floor and the walls', () => {
    for (const shots of Object.values(BED_SHOTS)) {
      expect(shots[0]!.at).toBe(0);
      shots.forEach((s, i) => {
        if (i) expect(s.at).toBeGreaterThan(shots[i - 1]!.at);
        for (const l of [s, ...(s.to ? [s.to] : [])]) {
          // The bedroom: x -1.48 to 4.68, z 0.82 to 5.3.
          expect(l.eye[0]).toBeGreaterThan(-1.48);
          expect(l.eye[2]).toBeGreaterThan(0.95);
          expect(l.eye[2]).toBeLessThan(5.2);
          expect(l.eye[1]).toBeGreaterThan(0.5);
        }
      });
    }
  });
  it('pans from her face to her hips', () => {
    const before = lensAt(BED_SHOTS.pillow_in, 5.6);
    const after = lensAt(BED_SHOTS.pillow_in, 7.5);
    expect(before.target[0]).toBeCloseTo(BED_LOOKS.herFaceOver.target[0]);
    expect(after.target[0]).toBeCloseTo(BED_LOOKS.seat.target[0]);
    expect(lensAt(BED_SHOTS.pillow_in, 0)).toMatchObject({ fov: BED_LOOKS.herFace.fov });
  });
});

describe('bedtime: the moving duvet', () => {
  it('blends between its frames and stays on the last one', () => {
    expect(frameAt(0, 8, 10)).toEqual({ a: 0, b: 1, k: 0 });
    expect(frameAt(0.1875, 8, 10)).toEqual({ a: 1, b: 2, k: 0.5 });
    expect(frameAt(99, 8, 10)).toEqual({ a: 9, b: 9, k: 0 });
  });
  it('has a flat cloth face straight up or down', () => {
    const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1]);
    const n = new Float32Array(12);
    gridNormals(pos, n, 1, 1);
    for (let i = 0; i < 12; i += 3) expect(Math.abs(n[i + 1]!)).toBeCloseTo(1);
  });
});

describe('bedtime: what she offers in the session', () => {
  it('the blanket over or the face-sit, whatever the story has opened, and always', () => {
    const q = askNow(view('bed_pillow'), locked, null, () => 0.99)!;
    expect(q.choices.map((c) => (c.change?.kind === 'position' ? c.change.to : c.change))).toEqual(['dutch_flat', 'bed_facesit', null]);
  });
  it('the blanket off or the face-sit under it', () => {
    const q = askNow(view('dutch_flat'), locked, null, () => 0.99)!;
    expect(q.choices.map((c) => (c.change?.kind === 'position' ? c.change.to : c.change))).toEqual(['bed_pillow', 'bed_facesit', null]);
  });
  it('once each, and nothing of it in the other positions', () => {
    expect(questionsFor(view('bed_pillow', { asked: ['bed_pillow_options'] }), locked).some((q) => q.id.includes('options'))).toBe(false);
    expect(questionsFor(view('bed_facesit'), locked).some((q) => q.id.includes('options'))).toBe(false);
    expect(askNow(view('bed_pillow', { farts: 2 }), locked, null, () => 0)).toBeNull();
  });
});
