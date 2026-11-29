// W5: the lean session plays the request's own position (the stink model's strength and build-up), a faint the
// build-up brings between beats ends the session (no bar at 100), and the floor session switches to all fours.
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
    this.played.push(`${part.meta.set as string}:${part.name}`);
  }
  extraFart(): void {}
  update(dt: number): void {
    if (this.part && !this.paused) this.t = Math.min(this.part.meta.duration, this.t + dt);
  }
}

function library(name: string): ClipSet {
  const clips = new Map<string, AnimationClip>();
  const meta: Record<string, ClipMeta> = {};
  const add = (part: string, m: ClipMeta): void => {
    for (const who of ['him', 'her', 'camera']) clips.set(`${part}/${who}`, { name: `${part}/${who}` } as AnimationClip);
    meta[`${part}/him`] = { ...m, set: name };
  };
  add('setup', { duration: 3 });
  for (let i = 0; i < 5; i++) add(`beat${i}`, { duration: 6, fartAt: 1.5, reachAt: 2.6 });
  add('beat5', { duration: 9, fartAt: 1.5, reachAt: 2.6, faintCutAt: 4, smirkAt: 6.5 });
  return { name, clips, meta };
}

const dt = 1 / 30;

beforeEach(() => {
  const save = newSave({ him: DEFAULT_LOOK, tolerance: 'glass', dress: 'dressed', seed: 1 });
  game.set({ phase: 'session', paused: false, save: { ...save, meter: 60, girls: { ...save.girls, sophie: { ...save.girls.sophie, gas: 100 } } } });
  useSessionUi.setState({ result: null, passedOut: false, lastHit: null });
  input.endFrame();
});

describe('the lean session plays its position', () => {
  it('runs the fart box with its build-up, and the faint the build-up brings ends the session', () => {
    const player = new FakePlayer();
    const run = new LeanSessionRun(player as unknown as ScenePlayer, library('box'), { situation: 'want_more', position: 'fart_box', girls: ['sophie'] }, {}, 3);
    run.start();
    expect(useSessionUi.getState().position).toBe('fart_box');
    let pressed = 0;
    for (let i = 0; i < 30 * 240 && !useSessionUi.getState().result; i++) {
      const ui = useSessionUi.getState();
      // Strong hits only on the first bar of each beat (no runs): the box's build-up does the rest.
      if (ui.phase === 'aim' && Math.abs(ui.cursor - 0.5) < 0.02) {
        input.press('Space');
        pressed++;
      }
      run.frame(dt);
    }
    const result = useSessionUi.getState().result;
    expect(result?.outcome).toBe('fainted');
    expect(pressed).toBeGreaterThan(0);
    // Never a bar left running at 100: the faint came through the tap-out beat.
    expect(player.played.some((p) => p.endsWith(':beat5'))).toBe(true);
  });

  it('switches the floor session to another library and position (her on all fours)', () => {
    const player = new FakePlayer();
    const run = new LeanSessionRun(player as unknown as ScenePlayer, library('floor'), { situation: 'want_more', position: 'floor_facesit', girls: ['sophie'] }, {}, 5);
    run.start();
    expect(useSessionUi.getState().position).toBe('floor_facesit');
    run.switchTo(library('fours'), 'all_fours');
    run.frame(dt);
    expect(player.played.at(-1)).toBe('fours:setup');
    expect(useSessionUi.getState().position).toBe('all_fours');
  });
});
