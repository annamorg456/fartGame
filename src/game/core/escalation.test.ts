import { describe, expect, it } from 'vitest';
import type { PositionId, SessionView } from './contracts.ts';
import { askNow, escalationHooks, FIRST_AT, questionsFor, TURNS_INTO } from './escalation.ts';
import { rand } from './random.ts';

const view = (o: Partial<SessionView> = {}): SessionView => ({
  situation: 'floor_rest', position: 'floor_facesit', mode: 'faint', girls: [{ id: 'sophie', gas: 60, mood: 70 }], meter: 30, farts: 3, seconds: 30, asked: [], ...o,
});
const all = { available: ['kiki' as const], unlocked: () => true };

describe('escalation questions', () => {
  it('offers the fart box from a face-sit, with a position change and a keep', () => {
    const q = questionsFor(view(), all).find((x) => x.id === 'switch_fart_box')!;
    expect(q.text).toBe('Should we use the fart box or keep face-sitting?');
    expect(q.choices[0]!.change).toEqual({ kind: 'position', to: 'fart_box' });
    expect(q.choices[1]!.change).toBeNull();
  });
  it('asks "can my friend try?" only with someone available and fewer than three girls', () => {
    expect(questionsFor(view(), all).some((q) => q.id === 'friend')).toBe(true);
    expect(questionsFor(view(), { ...all, available: [] }).some((q) => q.id === 'friend')).toBe(false);
    const three = view({ girls: [{ id: 'sophie', gas: 50, mood: 60 }, { id: 'elena', gas: 50, mood: 60 }, { id: 'maya', gas: 50, mood: 60 }] });
    expect(questionsFor(three, all).some((q) => q.id === 'friend')).toBe(false);
    const join = questionsFor(view(), all).find((q) => q.id === 'friend')!;
    expect(join.choices[0]!.change).toEqual({ kind: 'join', girl: 'kiki' });
  });
  it('asks bed or floor, a break when he is green, turns with two girls', () => {
    const qs = questionsFor(view({ meter: 60, girls: [{ id: 'sophie', gas: 50, mood: 60 }, { id: 'kiki', gas: 50, mood: 60 }] }), all);
    const ids = qs.map((q) => q.id);
    expect(ids).toContain('bed_floor');
    expect(ids).toContain('break');
    expect(ids).toContain('turns');
    const brk = qs.find((q) => q.id === 'break')!;
    expect(brk.choices[0]!.change).toEqual({ kind: 'break', seconds: 20 });
    expect(brk.choices[1]!.mood).toBeGreaterThan(0);
    const bf = qs.find((q) => q.id === 'bed_floor')!;
    expect(bf.choices[0]!.change).toEqual({ kind: 'room', to: 'bedroom', position: 'bed_facesit' });
  });
  it('respects the story\'s unlocks and asks nothing outside the faint mode', () => {
    const locked = { available: [], unlocked: (p: PositionId) => p !== 'fart_box' && p !== 'real_sit' && p !== 'bed_facesit' };
    expect(questionsFor(view(), locked)).toEqual([]);
    expect(questionsFor(view({ mode: 'rate' }), all)).toEqual([]);
  });
  it('never asks a question twice, and the sister is never the speaker', () => {
    const qs = questionsFor(view({ asked: ['friend', 'switch_fart_box', 'bed_floor'] }), all);
    expect(qs.map((q) => q.id)).not.toContain('friend');
    for (const p of Object.keys(TURNS_INTO) as PositionId[]) {
      for (const q of questionsFor(view({ position: p, meter: 70 }), all)) expect(q.speaker).not.toBe('chiara');
    }
  });
});

describe('pacing', () => {
  it('waits for the third fart, keeps a gap, stops after three', () => {
    const r = rand(1);
    expect(askNow(view({ farts: FIRST_AT - 1 }), all, null, r, 1)).toBeNull();
    expect(askNow(view({ farts: 3 }), all, null, r, 1)).not.toBeNull();
    expect(askNow(view({ farts: 4 }), all, 3, r, 1)).toBeNull();
    expect(askNow(view({ farts: 6 }), all, 3, r, 1)).not.toBeNull();
    expect(askNow(view({ farts: 9, asked: ['a', 'b', 'c'] }), all, 6, r, 1)).toBeNull();
  });
  it('puts the break first when he is close to fainting', () => {
    expect(askNow(view({ meter: 82 }), all, null, rand(2), 1)!.id).toBe('break');
  });
  it('the hooks ask at most once per fart count', () => {
    const hooks = escalationHooks(all, 5, 1);
    const first = hooks.ask!(view({ farts: 3 }));
    expect(first).not.toBeNull();
    expect(hooks.ask!(view({ farts: 3, asked: [first!.id] }))).toBeNull();
    expect(hooks.ask!(view({ farts: 4, asked: [first!.id] }))).toBeNull();
    expect(hooks.ask!(view({ farts: 6, asked: [first!.id] }))).not.toBeNull();
  });
});
