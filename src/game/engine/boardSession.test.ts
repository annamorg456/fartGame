// E2B: the board game on faces and the duel on the lean runtime (boardSession.ts, boardGame.ts): the girls take turns
// (one on him, one on Luca), each man answers the farts on him from his own beats, Luca's meter climbs (all of a fart on
// him, a share of his neighbour's), and the duel ends with a result. A fake scene player, as session.test.ts.
import type { AnimationClip } from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import type { SessionRequest } from '../core/contracts.ts';
import { DEFAULT_LOOK, newSave } from '../core/save.ts';
import type { SessionResult } from '../core/session.ts';
import type { ToleranceId } from '../core/types.ts';
import { input } from '../world/input.ts';
import { useSessionUi } from '../world/sessionUi.ts';
import { game } from '../world/store.ts';
import type { ClipMeta } from './assets.ts';
import { boardGirls, isBoard } from './boardGame.ts';
import { LeanBoardRun, nextTurn, victimOfTurn } from './boardSession.ts';
import type { ClipSet } from './clips.ts';
import type { ScenePart, ScenePlayer } from './scenePlayer.ts';

class FakePlayer {
  part: ScenePart | null = null;
  t = 0;
  paused = false;
  pov = false;
  kind = 'puff';
  run = 1;
  readonly played: string[] = [];
  readonly extras: Array<string | undefined> = [];

  play(part: ScenePart, o: { from?: number; kind?: string; run?: number } = {}): void {
    this.part = part;
    this.t = o.from ?? 0;
    this.kind = o.kind ?? this.kind;
    this.played.push(part.name);
  }

  get done(): boolean {
    return !!this.part && this.t >= this.part.meta.duration - 1e-3;
  }

  update(dt: number): void {
    if (this.part && !this.paused) this.t = Math.min(this.part.meta.duration, this.t + dt);
  }

  extraFart(_delay: number, who?: string): void {
    this.extras.push(who);
  }
}

const BEATS = [0, 1, 2, 3, 4, 5];
const PARTS = ['setup', ...BEATS.map((i) => `beat${i}`), ...BEATS.map((i) => `luca.beat${i}`)];
const clip = { name: 'fake', duration: 12 } as AnimationClip;
const metaOf = (name: string): ClipMeta => (name === 'setup' ? { duration: 6 }
  : name.endsWith('beat5') ? { duration: 12, fartAt: 1.5, reachAt: 2.9, faintCutAt: 4.3, smirkAt: 8.1 } : { duration: 10, fartAt: 1.5, reachAt: 2.9 });
const SET: ClipSet = {
  name: 'session-board-test',
  clips: new Map(PARTS.flatMap((p) => ['him', 'her', 'camera', 'luca', 'girl2'].map((k) => [`${p}/${k}`, clip] as const))),
  meta: Object.fromEntries(PARTS.map((p) => [`${p}/him`, metaOf(p)])),
};

function play(req: SessionRequest, tolerance: ToleranceId): { result: SessionResult | null; played: string[]; rival: number[]; extras: Array<string | undefined> } {
  const save = newSave({ him: DEFAULT_LOOK, tolerance, dress: 'dressed', seed: 5 });
  game.set({ save: { ...save, girls: { ...save.girls, sophie: { ...save.girls.sophie, gas: 100 }, kiki: { ...save.girls.kiki, gas: 100 } } } });
  const player = new FakePlayer();
  const run = new LeanBoardRun(player as unknown as ScenePlayer, SET, req, {}, 5);
  let result: SessionResult | null = null;
  run.onDone = (r) => {
    result = r;
  };
  run.start();
  const rival: number[] = [];
  for (let i = 0; i < 60 * 600 && !result; i++) {
    const phase = useSessionUi.getState().phase;
    if (phase === 'aim' || phase === 'run') input.press('Space');
    run.frame(1 / 60);
    const r = useSessionUi.getState().rival;
    if (r) rival.push(r.meter);
  }
  return { result, played: player.played, rival, extras: player.extras };
}

afterEach(() => {
  game.set({ save: null });
  useSessionUi.setState({ result: null, passedOut: false, rival: null });
});

describe('the board game and the duel (E2B)', () => {
  it('plays on the board stage when another guy is beside him, with two girls', () => {
    expect(isBoard({ situation: 'duel', position: 'floor_facesit', girls: ['sophie'], guys: ['luca'] })).toBe(true);
    expect(isBoard({ situation: 'want_more', position: 'floor_facesit', girls: ['sophie'] })).toBe(false);
    expect(boardGirls({ situation: 'duel', position: 'floor_facesit', girls: ['sophie'] })).toEqual(['sophie', 'kiki']);
    expect(boardGirls({ situation: 'duel', position: 'floor_facesit', girls: ['elena', 'maya'] })).toEqual(['elena', 'maya']);
  });

  it('alternates the turns while both girls have gas', () => {
    expect(victimOfTurn(0)).toBe('him');
    expect(victimOfTurn(1)).toBe('luca');
    expect(nextTurn(0, [50, 50])).toBe(1);
    expect(nextTurn(1, [50, 50])).toBe(0);
    expect(nextTurn(0, [50, 0])).toBe(0);
    expect(nextTurn(0, [0, 0])).toBeNull();
  });

  it('the duel: turns on him and on Luca, Luca\'s meter climbs, it ends with a result', () => {
    const { result, played, rival } = play({ situation: 'duel', position: 'floor_facesit', girls: ['sophie', 'kiki'], guys: ['luca'], mode: 'duel' }, 'average');
    expect(result).not.toBeNull();
    expect(result!.mode).toBe('duel');
    expect(['won', 'lost', 'draw']).toContain(result!.duel);
    const beats = played.filter((p) => p !== 'setup');
    expect(beats.some((p) => p.startsWith('luca.'))).toBe(true);
    expect(beats.some((p) => !p.startsWith('luca.'))).toBe(true);
    expect(Math.max(...rival)).toBeGreaterThan(20);
  });

  it('the board game: Luca lasts (never his tap-out), the session ends at his faint or with the gas', () => {
    const { result, played } = play({ situation: 'board_game', position: 'floor_facesit', girls: ['sophie', 'kiki'], guys: ['luca'] }, 'glass');
    expect(result).not.toBeNull();
    expect(result!.mode).toBe('faint');
    expect(played).not.toContain('luca.beat5');
  });
});
