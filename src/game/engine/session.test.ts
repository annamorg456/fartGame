import type { AnimationClip } from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import { newSave, DEFAULT_LOOK } from '../core/save.ts';
import { input } from '../world/input.ts';
import { useSessionUi } from '../world/sessionUi.ts';
import { game } from '../world/store.ts';
import type { ClipMeta } from './assets.ts';
import type { ClipSet } from './clips.ts';
import type { ScenePart, ScenePlayer } from './scenePlayer.ts';
import { LeanSessionRun } from './session.ts';

/** The scene player as the session uses it: the part, its time, done, paused (no three, no characters). */
class FakePlayer {
  part: ScenePart | null = null;
  t = 0;
  paused = false;
  pov = false;
  readonly played: string[] = [];

  get done(): boolean {
    return !!this.part && this.t >= this.part.meta.duration - 1e-3;
  }

  play(part: ScenePart, o: { from?: number } = {}): void {
    this.part = part;
    this.t = o.from ?? 0;
    this.paused = false;
    this.played.push(part.name);
  }

  extraFart(): void {
    // A run's follow-up: a sound and a cloud in the real player.
  }

  update(dt: number): void {
    if (this.part && !this.paused) this.t = Math.min(this.part.meta.duration, this.t + dt);
  }
}

/** A beat library like the baked one: the setup loop and six beats, the last (tap-out) with its faint cut and smirk. */
function library(): ClipSet {
  const clips = new Map<string, AnimationClip>();
  const meta: Record<string, ClipMeta> = {};
  const add = (name: string, m: ClipMeta): void => {
    for (const who of ['him', 'her', 'camera']) clips.set(`${name}/${who}`, { name: `${name}/${who}` } as AnimationClip);
    meta[`${name}/him`] = m;
  };
  add('setup', { duration: 3 });
  for (let i = 0; i < 5; i++) add(`beat${i}`, { duration: 6, fartAt: 1.5, reachAt: 2.6 });
  add('beat5', { duration: 9, fartAt: 1.5, reachAt: 2.6, faintCutAt: 4, smirkAt: 6.5 } as ClipMeta);
  return { name: 'session-test', clips, meta };
}

beforeEach(() => {
  const save = newSave({ him: DEFAULT_LOOK, tolerance: 'glass', dress: 'dressed', seed: 1 });
  game.set({ phase: 'session', paused: false, save: { ...save, meter: 75, girls: { ...save.girls, sophie: { ...save.girls.sophie, gas: 100 } } } });
  useSessionUi.setState({ result: null, passedOut: false, lastHit: null });
  input.endFrame();
});

describe('the lean session\'s faint', () => {
  it('a run\'s follow-up that finishes him plays the tap-out beat, and the faint comes (no freeze at 100)', () => {
    const player = new FakePlayer();
    const run = new LeanSessionRun(player as unknown as ScenePlayer, library(), { situation: 'want_more', position: 'floor_facesit', girls: ['sophie'] }, {}, 11);
    run.start();
    const pressedIn: string[] = [];
    const dt = 1 / 30;
    for (let i = 0; i < 30 * 90 && !useSessionUi.getState().result; i++) {
      const ui = useSessionUi.getState();
      // DEADLY on the bar (from 75 at Glass nose: 93, under 100), then DEADLY on its quick second bar (over 100).
      if ((ui.phase === 'aim' || ui.phase === 'run') && Math.abs(ui.cursor - 0.5) < 0.015 && pressedIn.length < 2) {
        input.press('Space');
        pressedIn.push(ui.phase);
      }
      run.frame(dt);
    }
    expect(pressedIn).toEqual(['aim', 'run']);
    expect(player.played).toContain('beat5');
    expect(useSessionUi.getState().result?.outcome).toBe('fainted');
    expect(useSessionUi.getState().result?.record.farts).toBe(2);
  });
});
