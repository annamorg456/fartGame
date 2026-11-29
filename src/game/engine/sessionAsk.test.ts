// The escalation questions in the lean session (E3A; engine/sessionAsk.ts) and a rated round with several girls: a fake
// scene player keeps it to the session's own rules.
import type { AnimationClip } from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import type { EscalationQuestion, FartGirlId, SessionChange, SessionView } from '../core/contracts.ts';
import { DEFAULT_LOOK, newSave } from '../core/save.ts';
import { setPlaySettings } from '../world/playSettings.ts';
import { useSessionUi } from '../world/sessionUi.ts';
import { game } from '../world/store.ts';
import type { ClipMeta } from './assets.ts';
import type { ClipSet } from './clips.ts';
import type { ScenePart, ScenePlayer } from './scenePlayer.ts';
import { LeanSessionRun } from './session.ts';

class FakePlayer {
  part: ScenePart | null = null;
  t = 0;
  paused = false;
  pov = false;
  kind = 'puff';
  run = 1;

  play(part: ScenePart, o: { from?: number; kind?: string; run?: number } = {}): void {
    this.part = part;
    this.t = o.from ?? 0;
    this.kind = o.kind ?? this.kind;
    this.run = o.run ?? 1;
  }

  get done(): boolean {
    return !!this.part && this.t >= this.part.meta.duration - 1e-3;
  }

  update(dt: number): void {
    if (this.part && !this.paused) this.t = Math.min(this.part.meta.duration, this.t + dt);
  }

  extraFart(): void {
    // No clouds or sounds here.
  }
}

const PARTS = ['setup', 'beat0', 'beat1', 'beat2', 'beat3', 'beat4', 'beat5'];
const clip = { name: 'fake', duration: 12 } as AnimationClip;
const metaOf = (name: string): ClipMeta => (name === 'setup' ? { duration: 6 }
  : name === 'beat5' ? { duration: 12, fartAt: 1.5, reachAt: 2.9, faintCutAt: 4.3, smirkAt: 8.1 } : { duration: 10, fartAt: 1.5, reachAt: 2.9 });
const SET: ClipSet = {
  name: 'session-test',
  clips: new Map(PARTS.flatMap((p) => ['him', 'her', 'camera'].map((k) => [`${p}/${k}`, clip] as const))),
  meta: Object.fromEntries(PARTS.map((p) => [`${p}/him`, metaOf(p)])),
};

afterEach(() => {
  game.set({ save: null });
  setPlaySettings({ autoBar: false });
  useSessionUi.setState({ result: null, passedOut: false });
});

const question = (change: SessionChange | null): EscalationQuestion => ({
  id: `q_${change?.kind ?? 'none'}`, speaker: 'sophie', text: 'Well?', choices: [{ id: 'yes', label: 'Yes.', change }, { id: 'no', label: 'No.', change: null, mood: 5 }],
});

function startRun(ask: (v: SessionView) => EscalationQuestion | null, can = true): LeanSessionRun {
  const base = newSave({ him: DEFAULT_LOOK, tolerance: 'iron', dress: 'dressed', seed: 9 });
  game.set({ save: { ...base, girls: { ...base.girls, sophie: { ...base.girls.sophie, gas: 95 }, kiki: { ...base.girls.kiki, gas: 95 } } }, dialog: null });
  setPlaySettings({ autoBar: true, askBare: false });
  return new LeanSessionRun(new FakePlayer() as unknown as ScenePlayer, SET, { situation: 'want_more', position: 'floor_facesit', girls: ['sophie'] }, { ask }, 9, { canChange: () => can });
}

/** Plays until her question is up (or `seconds` pass). */
function until(run: LeanSessionRun, seconds = 120): boolean {
  for (let i = 0; i < 60 * seconds; i++) {
    if (game.get().dialog) return true;
    run.frame(1 / 60);
  }
  return false;
}

async function answer(id: string): Promise<void> {
  const d = game.get().dialog!;
  game.set({ dialog: null });
  d.onPick(id);
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

describe('the escalation questions in the lean session (E3A)', () => {
  it('asks between farts with the running session in view; no: her mood, the bar goes on', async () => {
    const views: SessionView[] = [];
    const run = startRun((v) => {
      views.push(v);
      return v.farts >= 3 && !v.asked.length ? question({ kind: 'position', to: 'fart_box' }) : null;
    });
    const changes: SessionChange[] = [];
    run.onChange = async (c) => void changes.push(c);
    run.start();
    expect(until(run)).toBe(true);
    expect(useSessionUi.getState().phase).toBe('ask');
    expect(views.at(-1)!.position).toBe('floor_facesit');
    expect(views.at(-1)!.girls[0]!.id).toBe('sophie');
    const mood = game.get().save!.girls.sophie.mood;
    await answer('no');
    expect(game.get().save!.girls.sophie.mood).toBe(mood + 5);
    expect(changes).toEqual([]);
    const farts = run.farts;
    for (let i = 0; i < 60 * 12; i++) run.frame(1 / 60);
    expect(run.farts).toBeGreaterThan(farts);
    expect(views.at(-1)!.asked).toEqual(['q_position']);
  });

  it('yes: the world plays the change; the positions played are kept for the story', async () => {
    const run = startRun((v) => (v.asked.length ? null : question({ kind: 'position', to: 'fart_box' })));
    run.onChange = async (c) => {
      if (c.kind === 'position') run.switchTo(SET, c.to);
    };
    run.start();
    expect(until(run)).toBe(true);
    await answer('yes');
    expect(run.positionNow).toBe('fart_box');
    expect([...run.positions]).toEqual(['floor_facesit', 'fart_box']);
  });

  it('a break rests him, a friend joining takes her turns', async () => {
    let n = 0;
    const run = startRun(() => (n++ ? null : question({ kind: 'break', seconds: 20 })));
    run.start();
    expect(until(run)).toBe(true);
    await answer('yes');
    run.frame(1 / 60);
    expect(useSessionUi.getState().phase).toBe('break');
    let m = 0;
    const run2 = startRun(() => (m++ ? null : question({ kind: 'join', girl: 'kiki' })));
    run2.onChange = async (c) => {
      if (c.kind === 'join') run2.join(c.girl);
    };
    const turns: FartGirlId[] = [];
    run2.onTurn = (id) => void turns.push(id);
    run2.start();
    expect(until(run2)).toBe(true);
    await answer('yes');
    for (let i = 0; i < 60 * 30 && !turns.length; i++) run2.frame(1 / 60);
    expect(turns[0]).toBe('kiki');
    expect(run2.girlIds).toEqual(['sophie', 'kiki']);
  });

  it('a change the runtime cannot play is not asked', () => {
    const run = startRun(() => question({ kind: 'position', to: 'passing' }), false);
    run.start();
    expect(until(run, 40)).toBe(false);
  });
});

describe('a rated round with three girls (E3A)', () => {
  it('each girl does her own two acts, in turn, with gas for them', () => {
    const base = newSave({ him: DEFAULT_LOOK, tolerance: 'iron', dress: 'dressed', seed: 4 });
    game.set({ save: { ...base, girls: { ...base.girls, kiki: { ...base.girls.kiki, gas: 1 }, elena: { ...base.girls.elena, gas: 80 }, maya: { ...base.girls.maya, gas: 10 } } }, dialog: null });
    setPlaySettings({ autoBar: true, askBare: false });
    const acts: FartGirlId[] = [];
    const turns: FartGirlId[] = [];
    const run = new LeanSessionRun(new FakePlayer() as unknown as ScenePlayer, SET, { situation: 'contest', position: 'floor_facesit', girls: ['kiki', 'elena', 'maya'], mode: 'rate' }, { onFart: (f) => void acts.push(f.girl) }, 4);
    run.onTurn = (id) => void turns.push(id);
    let done = false;
    run.onDone = () => {
      done = true;
    };
    run.start();
    for (let i = 0; i < 60 * 120 && !done; i++) run.frame(1 / 60);
    expect(done).toBe(true);
    expect(acts).toEqual(['kiki', 'kiki', 'elena', 'elena', 'maya', 'maya']);
    expect(turns).toEqual(['elena', 'maya']);
  });
});
