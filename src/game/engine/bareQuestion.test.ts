// Going bare on the lean runtime (docs/GAME_FEEDBACK.md 7): the question between beats once his meter passes 40, its two
// answers in the dialog box, her reply, once more around 80 after "keep them on", never with the setting off, when she
// cannot go bare, or when the session is already Bare.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setPlaySettings } from '../world/playSettings.ts';
import { game } from '../world/store.ts';
import { BareQuestion } from './bareQuestion.ts';

const pick = (id: string): void => {
  const d = game.get().dialog!;
  game.set({ dialog: null });
  d.onPick(id);
};

describe('the bare question on the lean runtime', () => {
  afterEach(() => {
    game.set({ dialog: null });
    setPlaySettings({ askBare: true });
    vi.useRealTimers();
  });

  it('asks once his meter passes 40; "Take them off" makes her Bare, and her reply goes by itself', async () => {
    vi.useFakeTimers();
    const q = new BareQuestion(false, true, 'sophie');
    expect(q.due(39.9, 3, false)).toBeNull();
    expect(q.due(40, 3, false)).toBe('first');
    // Not while a faint is on its way.
    expect(q.due(60, 3, true)).toBeNull();
    const answer = q.ask('first', 3);
    const d = game.get().dialog!;
    expect(d.speaker).toBe('Sophie');
    expect(d.text.length).toBeGreaterThan(10);
    expect(d.choices.map((c) => c.label)).toEqual(['Keep them on', 'Take them off']);
    pick('off');
    await expect(answer).resolves.toBe('off');
    expect(q.bare).toBe(true);
    // Her reply, with nothing to pick, gone after a moment; she never asks again once Bare.
    expect(game.get().dialog?.choices).toEqual([]);
    vi.advanceTimersByTime(2000);
    expect(game.get().dialog).toBeNull();
    expect(q.due(85, 6, false)).toBeNull();
  });

  it('"Keep them on" leaves one more question around 80, after another fart', async () => {
    const q = new BareQuestion(false, true, 'sophie');
    const first = q.ask('first', 2);
    pick('keep');
    await expect(first).resolves.toBe('keep');
    expect(q.bare).toBe(false);
    expect(q.due(79, 5, false)).toBeNull();
    expect(q.due(81, 2, false)).toBeNull();
    expect(q.due(81, 5, false)).toBe('again');
    const again = q.ask('again', 5);
    pick('keep');
    await again;
    expect(q.due(95, 8, false)).toBeNull();
  });

  it('never asks with the setting off, when she cannot go bare, or when the session is Bare already', () => {
    setPlaySettings({ askBare: false });
    expect(new BareQuestion(false, true, 'sophie').due(50, 3, false)).toBeNull();
    setPlaySettings({ askBare: true });
    expect(new BareQuestion(false, false, 'sophie').due(50, 3, false)).toBeNull();
    const bare = new BareQuestion(true, true, 'sophie');
    expect(bare.bare).toBe(true);
    expect(bare.due(50, 3, false)).toBeNull();
  });
});
