// Two girls taking turns in the lean session (E2A; engine/session.ts onTurn): two farts of hers, then the next girl's
// turn; the HUD follows the girl on him; the save takes the gas each one used. A fake scene player keeps it to the
// session's own rules.
import type { AnimationClip } from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import type { FartGirlId } from '../core/contracts.ts';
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

describe('two girls taking turns (E2A)', () => {
  it('two farts each, then the other girl; the HUD follows her; the save takes both girls\' gas', () => {
    const base = newSave({ him: DEFAULT_LOOK, tolerance: 'iron', dress: 'dressed', seed: 9 });
    game.set({ save: { ...base, girls: { ...base.girls, sophie: { ...base.girls.sophie, gas: 95 }, kiki: { ...base.girls.kiki, gas: 95 } } } });
    setPlaySettings({ autoBar: true });
    const run = new LeanSessionRun(new FakePlayer() as unknown as ScenePlayer, SET, { situation: 'want_more', position: 'floor_facesit', girls: ['sophie', 'kiki'] }, {}, 9);
    const turns: Array<{ id: FartGirlId; farts: number }> = [];
    run.onTurn = (id) => turns.push({ id, farts: run.farts });
    run.start();
    const hudGirls = new Set<string>();
    for (let i = 0; i < 60 * 240 && turns.length < 3 && run.meterNow < 90; i++) {
      run.frame(1 / 60);
      hudGirls.add(useSessionUi.getState().girl ?? '');
    }
    expect(turns.length).toBeGreaterThanOrEqual(2);
    expect(turns[0]!.id).toBe('kiki');
    expect(turns[1]!.id).toBe('sophie');
    expect(hudGirls).toContain('kiki');
    expect(useSessionUi.getState().girls?.map((g) => g.id)).toEqual(['sophie', 'kiki']);
    run.finish('survived');
    const after = game.get().save!;
    expect(after.girls.sophie.gas).toBeLessThan(95);
    expect(after.girls.kiki.gas).toBeLessThan(95);
  });

  it('one girl: no turns', () => {
    game.set({ save: newSave({ him: DEFAULT_LOOK, tolerance: 'iron', dress: 'dressed', seed: 5 }) });
    setPlaySettings({ autoBar: true });
    const run = new LeanSessionRun(new FakePlayer() as unknown as ScenePlayer, SET, { situation: 'want_more', position: 'floor_facesit', girls: ['sophie'] }, {}, 5);
    let turned = false;
    run.onTurn = () => {
      turned = true;
    };
    run.start();
    for (let i = 0; i < 60 * 60; i++) run.frame(1 / 60);
    expect(turned).toBe(false);
  });
});
