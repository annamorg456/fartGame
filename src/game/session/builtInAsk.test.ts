import { describe, expect, it } from 'vitest';
import type { SessionView } from '../core/contracts.ts';
import { builtInAsk } from './builtInAsk.ts';

const view = (o: Partial<SessionView> = {}): SessionView => ({
  situation: 'want_more', position: 'floor_facesit', mode: 'faint', girls: [{ id: 'sophie', gas: 60, mood: 70 }],
  meter: 30, farts: 3, seconds: 30, asked: [], ...o,
});

describe('the built-in escalation questions', () => {
  it('waits for the third fart and spaces the questions', () => {
    expect(builtInAsk(view({ farts: 2 }), [], 0, () => 0)).toBeNull();
    expect(builtInAsk(view({ farts: 4 }), [], 3, () => 0)).toBeNull();
    expect(builtInAsk(view(), [], 0, () => 0)).not.toBeNull();
  });

  it('offers the fart box on a face-sit, a friend who is home, a break when he is green', () => {
    expect(builtInAsk(view(), [], 0, () => 0)?.id).toBe('box');
    const q = builtInAsk(view({ asked: ['box'] }), ['kiki'], 0, () => 0);
    expect(q?.id).toBe('friend');
    expect(q?.choices[0]?.change).toEqual({ kind: 'join', girl: 'kiki' });
    expect(builtInAsk(view({ meter: 80 }), ['kiki'], 0, () => 0.9)?.id).toBe('break');
  });

  it('never asks the same thing twice, nor in a request game', () => {
    expect(builtInAsk(view({ asked: ['box'] }), [], 0, () => 0)).toBeNull();
    expect(builtInAsk(view({ mode: 'rate' }), ['kiki'], 0, () => 0)).toBeNull();
  });
});
