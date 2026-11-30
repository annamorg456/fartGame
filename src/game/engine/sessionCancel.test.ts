// C in a session (engine/sessionCancel.ts): asked, "keep going" goes on (her own question back), "stop" ends it; the gas she
// spent stays spent and nothing is counted (core/session.ts cancelSession).
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_LOOK, newSave } from '../core/save.ts';
import { cancelSession } from '../core/session.ts';
import { input } from '../world/input.ts';
import { useSessionUi } from '../world/sessionUi.ts';
import { game } from '../world/store.ts';
import { canAsk, SessionCancel } from './sessionCancel.ts';

const save = () => newSave({ him: DEFAULT_LOOK, tolerance: 'average', dress: 'dressed', seed: 5 });
const pick = (id: string): void => {
  const d = game.get().dialog!;
  game.set({ dialog: null });
  d.onPick(id);
};

describe('C stops a session', () => {
  let ended = 0;
  const make = (): SessionCancel => new SessionCancel({
    girl: () => 'sophie', fade: () => Promise.resolve(),
    end: () => {
      ended++;
      game.set({ phase: 'roam' });
    },
  });
  beforeEach(() => {
    ended = 0;
    input.endFrame();
    game.set({ save: save(), phase: 'session', dialog: null, paused: false, tutorial: false, toast: null });
    useSessionUi.setState({ phase: 'aim', passedOut: false, result: null });
  });

  it('waits while she asks, and goes on after "keep going"', () => {
    const c = make();
    expect(c.frame()).toBe(false);
    input.press('KeyC');
    expect(c.frame()).toBe(true);
    expect(game.get().dialog?.choices.map((x) => x.id)).toEqual(['stop', 'go']);
    expect(c.frame()).toBe(true);
    // A bar press meanwhile is dropped, not kept for later.
    input.press('Space');
    expect(c.frame()).toBe(true);
    pick('go');
    expect(c.frame()).toBe(false);
    expect(input.take('Space')).toBe(false);
    expect(ended).toBe(0);
  });

  it('ends it on "stop", with her word in free roam', async () => {
    const c = make();
    input.press('KeyC');
    c.frame();
    pick('stop');
    expect(c.frame()).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(ended).toBe(1);
    expect(game.get().phase).toBe('roam');
    expect(game.get().toast?.text).toContain('Sophie');
  });

  it('brings her own question back, not a line with nothing to pick', () => {
    const c = make();
    useSessionUi.setState({ phase: 'ask' });
    const hers = { speaker: 'Sophie', text: 'Want me on all fours?', choices: [{ id: 'fours', label: 'Yes.' }], onPick: () => undefined };
    game.set({ dialog: hers });
    input.press('KeyC');
    expect(c.frame()).toBe(true);
    pick('go');
    expect(game.get().dialog).toBe(hers);
    game.set({ dialog: { ...hers, choices: [] } });
    input.press('KeyC');
    c.frame();
    pick('go');
    expect(game.get().dialog).toBeNull();
  });

  it('is not there while he faints, on the card, in the tutorial, paused, or during a change of hers', () => {
    const g = { phase: 'session', paused: false, tutorial: false, dialog: null };
    const ui = { phase: 'aim', passedOut: false, result: null };
    expect(canAsk(g, ui)).toBe(true);
    expect(canAsk({ ...g, phase: 'cutscene' }, { ...ui, phase: 'setup' })).toBe(true);
    expect(canAsk(g, { ...ui, phase: 'faint' })).toBe(false);
    expect(canAsk({ ...g, phase: 'result' }, ui)).toBe(false);
    expect(canAsk({ ...g, tutorial: true }, ui)).toBe(false);
    expect(canAsk({ ...g, paused: true }, ui)).toBe(false);
    expect(canAsk(g, { ...ui, phase: 'ask' })).toBe(false);
    expect(canAsk({ ...g, dialog: {} }, { ...ui, phase: 'ask' })).toBe(true);
  });

  it('keeps what was spent, and counts nothing', () => {
    const s = save();
    const before = { ...s, girls: { ...s.girls, sophie: { ...s.girls.sophie, gas: 60, mood: 50 } } };
    const after = cancelSession(before, 42, [{ id: 'sophie', gasUsed: 25 }]);
    expect(after.girls.sophie.gas).toBe(35);
    expect(after.girls.sophie.mood).toBe(50);
    expect(after.meter).toBe(42);
    expect(after.stats).toEqual(before.stats);
    expect(after.records).toEqual(before.records);
  });
});
