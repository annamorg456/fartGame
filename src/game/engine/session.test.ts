// The lean floor session's faint (engine/session.ts): a faint with no tap-out beat on air (a run's follow-up predicted
// it, or the meter got there between beats) still freezes on PASSED OUT and ends in the card. Before, the faint frame
// waited for a faint cut the beat on air did not have, and the lean smoke check hung there. A fake scene player keeps
// it to the session's own rules (no world, no clips posed).
import type { AnimationClip } from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_LOOK, newSave } from '../core/save.ts';
import type { SessionResult } from '../core/session.ts';
import { useSessionUi } from '../world/sessionUi.ts';
import { game } from '../world/store.ts';
import type { ClipMeta } from './assets.ts';
import type { ClipSet } from './clips.ts';
import type { ScenePart, ScenePlayer } from './scenePlayer.ts';
import { LeanSessionRun } from './session.ts';

/** The scene player's clock and parts without a world. */
class FakePlayer {
  part: ScenePart | null = null;
  t = 0;
  paused = false;
  pov = false;
  kind = 'puff';
  run = 1;
  readonly played: Array<{ name: string; from: number }> = [];

  play(part: ScenePart, o: { from?: number; kind?: string; run?: number } = {}): void {
    this.part = part;
    this.t = o.from ?? 0;
    this.paused = false;
    this.kind = o.kind ?? this.kind;
    this.run = o.run ?? 1;
    this.played.push({ name: part.name, from: this.t });
  }

  get done(): boolean {
    return !!this.part && this.t >= this.part.meta.duration - 1e-3;
  }

  update(dt: number): void {
    if (this.part && !this.paused) this.t = Math.min(this.part.meta.duration, this.t + dt);
  }

  extraFart(): void {
    // The fake player plays no clouds or sounds.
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
const partOf = (name: string): ScenePart => ({ name, him: clip, her: clip, camera: clip, pov: null, meta: metaOf(name) });

/** The session's state the smoke check reached (test access to its private fields). */
interface Inside {
  phase: string;
  faintPredicted: boolean;
  faintBeat: boolean;
  meter: { meter: number };
  /** The session clock when the beat on air started (hit() sets it). */
  beatAt: number;
}

afterEach(() => {
  game.set({ save: null });
  useSessionUi.setState({ result: null, passedOut: false });
});

describe('the lean floor session', () => {
  it('faints into PASSED OUT and the card when the beat on air has no faint cut', () => {
    game.set({ save: newSave({ him: DEFAULT_LOOK, tolerance: 'average', dress: 'dressed', seed: 3 }) });
    const player = new FakePlayer();
    const run = new LeanSessionRun(player as unknown as ScenePlayer, SET, { situation: 'want_more', position: 'floor_facesit', girls: ['sophie'] }, {}, 3);
    let result: SessionResult | null = null;
    run.onDone = (r) => {
      result = r;
    };
    run.start();
    // A run's follow-up predicted the faint: a beat with no faint cut on air, the meter at 100.
    player.play(partOf('beat2'));
    const inside = run as unknown as Inside;
    inside.phase = 'playing';
    inside.beatAt = 0;
    inside.faintPredicted = true;
    inside.faintBeat = false;
    inside.meter = { ...inside.meter, meter: 100 };
    let passedOut = false;
    for (let i = 0; i < 60 * 20 && !result; i++) {
      run.frame(1 / 60);
      if (useSessionUi.getState().passedOut) passedOut = true;
    }
    // The tap-out beat joined just before its faint cut, the frame froze on PASSED OUT, then the card.
    const tap = player.played.find((p) => p.name === 'beat5');
    expect(tap?.from).toBeCloseTo(3.9, 5);
    expect(passedOut).toBe(true);
    expect(result).not.toBeNull();
    expect(result!.outcome).toBe('fainted');
  });

  it('keeps the tap-out beat on air when the faint comes through it', () => {
    game.set({ save: newSave({ him: DEFAULT_LOOK, tolerance: 'average', dress: 'dressed', seed: 4 }) });
    const player = new FakePlayer();
    const run = new LeanSessionRun(player as unknown as ScenePlayer, SET, { situation: 'want_more', position: 'floor_facesit', girls: ['sophie'] }, {}, 4);
    let result: SessionResult | null = null;
    run.onDone = (r) => {
      result = r;
    };
    run.start();
    player.play(partOf('beat5'), { from: 1.0 });
    const inside = run as unknown as Inside;
    inside.phase = 'playing';
    inside.beatAt = 0;
    inside.faintPredicted = true;
    inside.faintBeat = true;
    let passedOut = false;
    for (let i = 0; i < 60 * 20 && !result; i++) {
      run.frame(1 / 60);
      if (useSessionUi.getState().passedOut) passedOut = true;
    }
    // No second start of the tap-out beat: it played on from 1 s to its faint cut.
    expect(player.played.filter((p) => p.name === 'beat5')).toHaveLength(1);
    expect(passedOut).toBe(true);
    expect(result!.outcome).toBe('fainted');
  });
});
