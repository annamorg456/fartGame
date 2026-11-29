// E2B: the lean session's modes (world/sessionModes.ts on engine/session.ts): a rated round (contest training) is two
// single acts with no runs, then it ends with no faint mode and its screen after; a guess is one act. A fake scene
// player keeps it to the session's rules (no world, no clips posed), as session.test.ts.
import type { AnimationClip } from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import type { SessionRequest } from '../core/contracts.ts';
import { DEFAULT_LOOK, newSave } from '../core/save.ts';
import type { SessionResult } from '../core/session.ts';
import { input } from '../world/input.ts';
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
  readonly played: string[] = [];
  extras = 0;

  play(part: ScenePart, o: { from?: number; kind?: string; run?: number } = {}): void {
    this.part = part;
    this.t = o.from ?? 0;
    this.kind = o.kind ?? this.kind;
    this.run = o.run ?? 1;
    this.played.push(part.name);
  }

  get done(): boolean {
    return !!this.part && this.t >= this.part.meta.duration - 1e-3;
  }

  update(dt: number): void {
    if (this.part && !this.paused) this.t = Math.min(this.part.meta.duration, this.t + dt);
  }

  extraFart(): void {
    this.extras++;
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

/** Plays a session to its end, pressing the bar whenever it shows; returns the result and the farts it reported. */
function play(req: SessionRequest): { result: SessionResult | null; farts: number; extras: number; acts: Array<{ done: number; total: number } | null> } {
  // A tough man (no faint in two acts) and Sophie loaded.
  const save = newSave({ him: DEFAULT_LOOK, tolerance: 'iron', dress: 'dressed', seed: 9 });
  game.set({ save: { ...save, girls: { ...save.girls, sophie: { ...save.girls.sophie, gas: 100 } } } });
  const player = new FakePlayer();
  let farts = 0;
  const run = new LeanSessionRun(player as unknown as ScenePlayer, SET, req, { onFart: () => void farts++ }, 9);
  let result: SessionResult | null = null;
  run.onDone = (r) => {
    result = r;
  };
  run.start();
  const acts: Array<{ done: number; total: number } | null> = [];
  for (let i = 0; i < 60 * 90 && !result; i++) {
    const phase = useSessionUi.getState().phase;
    if (phase === 'aim' || phase === 'run') input.press('Space');
    run.frame(1 / 60);
    acts.push(useSessionUi.getState().acts);
  }
  return { result, farts, extras: player.extras, acts };
}

afterEach(() => {
  game.set({ save: null });
  useSessionUi.setState({ result: null, passedOut: false });
});

describe('the lean session\'s modes (E2B)', () => {
  it('a rated round: two single acts (no runs), then over, counting nothing for the faint', () => {
    const { result, farts, extras, acts } = play({ situation: 'contest', position: 'floor_facesit', girls: ['sophie'], mode: 'rate' });
    expect(result).not.toBeNull();
    expect(result!.mode).toBe('rate');
    expect(result!.outcome).toBe('survived');
    expect(farts).toBe(2);
    expect(extras).toBe(0);
    expect(acts.some((a) => a?.total === 2 && a.done === 1)).toBe(true);
  });

  it('a guess: one act, then over', () => {
    const { result, farts } = play({ situation: 'passing_fart', position: 'floor_facesit', girls: ['sophie'], mode: 'guess' });
    expect(result!.mode).toBe('guess');
    expect(farts).toBe(1);
  });
});
