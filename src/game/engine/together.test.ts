// All the girls on him at once (the user, 2026-11-30): the choice that does it, where, who, and that every press is
// everyone's: each girl who has gas farts, one with none does not, and no turn is taken.
import { AnimationClip } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { askNow, questionsFor } from '../core/escalation.ts';
import type { FartGirlId, SessionRequest, SessionView } from '../core/contracts.ts';
import { withGirl } from '../core/gas.ts';
import { DEFAULT_LOOK, newSave } from '../core/save.ts';
import { HITS } from '../core/stink.ts';
import { game } from '../world/store.ts';
import type { ClipSet } from './clips.ts';
import type { ScenePlayer } from './scenePlayer.ts';
import { togetherGirls, togetherMoves, togetherPlaceOf, togetherPosition, togetherSet, TOGETHER_SHARE } from './together.ts';

vi.mock('./audio.ts', () => ({ playFart: () => undefined, playVoice: () => undefined }));
const { LeanSessionRun } = await import('./session.ts');
const { useSessionUi } = await import('../world/sessionUi.ts');

const view = (girls: FartGirlId[], o: Partial<SessionView> = {}): SessionView => ({
  situation: 'bedtime', position: 'bed_facesit', mode: 'faint', girls: girls.map((id) => ({ id, gas: 60, mood: 70 })), meter: 20, farts: 3, seconds: 30, asked: [], ...o,
});

describe('the choice', () => {
  it('"Both at once" is all of them on him, and it is asked first with more girls', () => {
    const q = askNow(view(['kiki', 'elena']), { available: ['maya'], unlocked: () => true }, null, () => 0.99)!;
    expect(q.id).toBe('turns');
    expect(q.choices.map((c) => [c.label, c.change?.kind])).toEqual([['Take turns.', 'turns'], ['Both at once.', 'together']]);
    const three = questionsFor(view(['kiki', 'elena', 'maya']), { available: [], unlocked: () => false }).find((x) => x.id === 'turns')!;
    expect(three.choices[1]!.label).toBe('All at once.');
  });
  it('is not asked with one girl', () => {
    expect(questionsFor(view(['kiki']), { available: [], unlocked: () => false }).some((q) => q.id === 'turns')).toBe(false);
  });
});

describe('where and who', () => {
  it('on the bed in the bedroom, else on the living room floor', () => {
    for (const p of ['bed_facesit', 'dutch_flat', 'bed_pillow', 'fart_box'] as const) expect(togetherPlaceOf(p)).toBe('bed');
    for (const p of ['floor_facesit', 'couch_sit', 'seat_box', 'hip_sniff'] as const) expect(togetherPlaceOf(p)).toBe('rug');
    expect(togetherPlaceOf('all_fours', 'bedroom')).toBe('bed');
    expect(togetherPosition('bed')).toBe('bed_facesit');
    expect(togetherMoves('couch_sit')).toBe(true);
    expect(togetherMoves('floor_facesit')).toBe(false);
    expect(togetherSet({ ...DEFAULT_LOOK, body: 'fit' }, 'bed')).toBe('session-together-bed-fit');
  });
  it('the girl on him first, at most three', () => {
    expect(togetherGirls('elena', ['kiki', 'elena', 'maya'])).toEqual(['elena', 'kiki', 'maya']);
    expect(togetherGirls('sophie', ['sophie', 'kiki', 'elena', 'maya'])).toHaveLength(3);
    // The user: two at the same time is double the stink.
    expect(TOGETHER_SHARE).toBe(1);
  });
});

/** A set with the parts the run plays (the clips are never posed here). */
function fakeSet(name: string, riders: readonly string[]): ClipSet {
  const clips = new Map<string, AnimationClip>();
  const meta: Record<string, { duration: number; fartAt: number; reachAt: number }> = {};
  for (const part of ['setup', 'beat0', 'beat1', 'beat2', 'beat3', 'beat4', 'beat5']) {
    for (const who of ['him', 'her', 'camera', ...riders]) clips.set(`${part}/${who}`, new AnimationClip(`${part}/${who}`, 5, []));
    meta[`${part}/him`] = { duration: 5, fartAt: 1.5, reachAt: 2.9 };
  }
  return { name, clips, meta } as unknown as ClipSet;
}

describe('a press', () => {
  const played: Array<{ name: string; extras: string[]; mute: string[]; kinds: string[] }> = [];
  const player = {
    t: 0, done: false, pov: false, part: null, kind: 'puff', run: 1, answer: null,
    play(part: { name: string; extras?: Record<string, unknown> }, o: { mute?: ReadonlySet<string>; kinds?: Record<string, string> } = {}) {
      played.push({ name: part.name, extras: Object.keys(part.extras ?? {}), mute: [...(o.mute ?? [])], kinds: Object.keys(o.kinds ?? {}) });
    },
    update: () => undefined, extraFart: () => undefined,
  } as unknown as ScenePlayer;
  const girls: FartGirlId[] = ['kiki', 'elena', 'maya'];

  beforeEach(() => {
    played.length = 0;
    let s = newSave({ him: DEFAULT_LOOK, tolerance: 'iron', dress: 'dressed', seed: 3 });
    for (const g of girls) s = withGirl(s, g, (x) => ({ ...x, gas: g === 'maya' ? 0 : 80 }));
    game.set({ save: s });
  });

  it('is everyone\'s who has gas; nobody\'s turn comes', () => {
    const req: SessionRequest = { situation: 'bedtime', position: 'bed_facesit', girls };
    const run = new LeanSessionRun(player, fakeSet('a', []), req, {}, 5);
    const turns: string[] = [];
    run.onTurn = (id) => turns.push(id);
    const farted: string[] = [];
    run.hooks.onFart = (f) => farted.push(f.girl);
    run.start();
    run.switchTo(fakeSet('b', ['girl2', 'girl3']), 'bed_facesit', ['kiki', 'elena', 'maya']);
    expect(run.together).toBe(true);
    expect(played.at(-1)!.extras).toEqual(['girl2', 'girl3']);
    (run as unknown as { hit(z: string, r: number): void }).hit('normal', 1);
    // Maya has no gas: she does not fart, the other two do, on one press.
    expect(farted).toEqual(['kiki', 'elena']);
    expect(played.at(-1)!.mute).toEqual(['girl3']);
    expect(played.at(-1)!.kinds).toEqual(['her', 'girl2']);
    const ui = (): Record<string, number> => Object.fromEntries(useSessionUi.getState().girls.map((g) => [g.id, g.gas]));
    (run as unknown as { publish(f: boolean): void }).publish(true);
    expect(ui().kiki).toBeCloseTo(80 - HITS.normal.gas);
    expect(ui().elena).toBeCloseTo(80 - HITS.normal.gas);
    expect(ui().maya).toBe(0);
    expect(useSessionUi.getState().together).toBe(3);
    // Their turn never comes, however many presses.
    expect((run as unknown as { nextTurn(f?: boolean): boolean }).nextTurn(true)).toBe(false);
    expect(turns).toEqual([]);
  });

  it('one at a time again elsewhere', () => {
    const run = new LeanSessionRun(player, fakeSet('a', []), { situation: 'bedtime', position: 'bed_facesit', girls }, {}, 5);
    run.start();
    run.switchTo(fakeSet('b', ['girl2', 'girl3']), 'bed_facesit', ['kiki', 'elena', 'maya']);
    run.switchTo(fakeSet('c', []), 'fart_box');
    expect(run.together).toBe(false);
    const farted: string[] = [];
    run.hooks.onFart = (f) => farted.push(f.girl);
    (run as unknown as { hit(z: string, r: number): void }).hit('normal', 1);
    expect(farted).toEqual(['kiki']);
  });
});
