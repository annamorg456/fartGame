// The lean runtime's positions (W3, W4): the registry's sets per his body, where free roam picks up, what a position
// changes in the house, the dutch oven's duvet, and the stink model's
// strength each position gives in the lean session (docs/GAME_PLAN.md §7.1: the real sit 1.7, behind the chair 1.0 with
// a low build-up; the floor's squat 1.5).
import type { AnimationClip } from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PositionId, SessionRequest } from '../../core/contracts.ts';
import { DEFAULT_LOOK, newSave } from '../../core/save.ts';
import { input } from '../../world/input.ts';
import { useSessionUi } from '../../world/sessionUi.ts';
import { game } from '../../world/store.ts';
import type { ClipMeta } from '../assets.ts';
import type { ClipSet } from '../clips.ts';
import type { ScenePart, ScenePlayer } from '../scenePlayer.ts';
import { LeanSessionRun } from '../session.ts';
import type { LeanWorld } from '../world.ts';
import { bumpLift, bumpWeights, clothTop, gasFills, underCloth } from './duvet.ts';
import { foursSet } from './floorFours.ts';
import { afterOf, leanPosition, LEAN_POSITIONS } from './index.ts';

describe('the seated positions (W3)', () => {
  it('play their own sets per his body; the couch hides its throw pillows and lifts its fabric meanwhile', () => {
    expect(leanPosition('couch_sit').set({ ...DEFAULT_LOOK, body: 'built' })).toBe('session-couch_sit-built');
    expect(leanPosition('behind_chair').set(DEFAULT_LOOK)).toBe(`session-behind_chair-${DEFAULT_LOOK.body}`);
    const calls: string[] = [];
    const house = {
      hideBaked: (m: string, on: boolean) => void calls.push(`hide ${m} ${on}`),
      liftBaked: (m: string, on: boolean) => void calls.push(`lift ${m} ${on}`),
    };
    const set: ClipSet = { name: 't', clips: new Map(), meta: {} };
    const stage = leanPosition('couch_sit').enter!({ world: { house } as unknown as LeanWorld, set, player: null as unknown as ScenePlayer });
    expect(calls).toEqual(['hide living:throw_pillows_01 true', 'lift living:fabric true']);
    (stage as { leave(): void }).leave();
    expect(calls.slice(2)).toEqual(['hide living:throw_pillows_01 false', 'lift living:fabric false']);
    expect(leanPosition('behind_chair').enter).toBeUndefined();
  });
});

describe('the lean runtime\'s session positions (W4)', () => {
  it('plays each position from its own beat library, per his body', () => {
    expect(leanPosition('floor_facesit').set({ ...DEFAULT_LOOK, body: 'built' })).toBe('session-built');
    expect(leanPosition('bed_facesit').set({ ...DEFAULT_LOOK, body: 'skinny' })).toBe('session-bed-skinny');
    expect(leanPosition('dutch_oven').set({ ...DEFAULT_LOOK, body: 'fit' })).toBe('session-dutch-fit');
    for (const [id, pos] of Object.entries(LEAN_POSITIONS)) expect(pos.id).toBe(id);
  });

  it('plays a position that has no library yet as the floor face-sit', () => {
    expect(leanPosition('passing').id).toBe('floor_facesit');
  });

  it('picks free roam up where the set says, her activity one the lean free roam stages', () => {
    const bed = leanPosition('bed_facesit');
    expect(afterOf(bed, { duration: 2, after: { x: 0.8, z: 1.5, yaw: -80 }, afterActivity: 'bed_phone' })).toEqual({ at: { x: 0.8, z: 1.5, yaw: -80 }, activity: 'phone' });
    expect(afterOf(bed, undefined)).toEqual(bed.after);
    expect(afterOf(leanPosition('floor_facesit'), { duration: 2 })).toEqual({ at: { x: -4.3, z: 2.55, yaw: 180 }, activity: 'tv' });
    expect(afterOf(bed, { duration: 2, after: { x: 'no' }, afterActivity: 'juggling' })).toEqual(bed.after);
  });
});

describe('the dutch oven\'s duvet (W4)', () => {
  it('lifts the cloth round her hips only (a Gaussian on the floor plan)', () => {
    const at: [number, number, number] = [-0.4, 0.75, 3.2];
    const w = bumpWeights([-0.4, 0.8, 3.2, -0.4 + 0.17, 0.8, 3.2, -0.4, 0.5, 3.2 + 0.6, 1.5, 0.8, 3.2], at, 0.17);
    expect(w[0]).toBeCloseTo(1, 5);
    expect(w[1]).toBeCloseTo(Math.exp(-0.5), 3);
    expect(w[2]).toBe(0);
    expect(w[3]).toBe(0);
  });

  it('swells with a fart (the studio\'s envelope: up in 0.3 s, held, down in 1.5 s), bigger ones more, never past its cap', () => {
    expect(bumpLift([], 0.14)).toBe(0);
    expect(bumpLift([{ age: 0, size: 1 }], 0.14)).toBe(0);
    expect(bumpLift([{ age: 0.4, size: 1 }], 0.14)).toBeCloseTo(0.14, 5);
    expect(bumpLift([{ age: 0.4, size: 2 }], 0.14)).toBeGreaterThan(0.14);
    expect(bumpLift([{ age: 1.4, size: 1 }], 0.14)).toBeLessThan(0.14);
    expect(bumpLift([{ age: 3, size: 1 }], 0.14)).toBe(0);
    expect(bumpLift([{ age: 0.4, size: 4 }, { age: 0.5, size: 4 }, { age: 0.6, size: 4 }], 0.14)).toBeCloseTo(0.14 * 2.2, 5);
  });
});

describe('the lens under the duvet (the inside camera of the dutch oven)', () => {
  // A dome over x 0 (1.2 m high) falling to the mattress at 0.5 m, its side hanging down to 0.3 at x 0.5.
  const cloth = [-0.5, 0.56, 0, -0.25, 1.0, 0, 0, 1.2, 0, 0.25, 1.0, 0, 0.5, 0.56, 0, 0.5, 0.3, 0];

  it('finds the cloth over a floor point, the highest of it, and none off the bed', () => {
    expect(clothTop(cloth, 0.02, 0.01)).toBe(1.2);
    expect(clothTop(cloth, 0.5, 0)).toBe(0.56);
    expect(clothTop(cloth, 2, 0)).toBeNull();
  });

  it('thickens fart by fart up to a full haze, then no more', () => {
    expect(gasFills(0, true)).toBe(2);
    expect(gasFills(0, false)).toBe(1);
    expect(gasFills(2, true)).toBe(1);
    expect(gasFills(3, true)).toBe(0);
  });

  it('is under it only below the cloth', () => {
    expect(underCloth(cloth, { x: 0, y: 0.95, z: 0 })).toBe(true);
    expect(underCloth(cloth, { x: 0, y: 1.3, z: 0 })).toBe(false);
    expect(underCloth(cloth, { x: 1.9, y: 0.9, z: 1.75 })).toBe(false);
  });
});

/** The scene player as the session uses it (no three, no characters). */
class FakePlayer {
  part: ScenePart | null = null;
  t = 0;
  paused = false;
  pov = false;

  get done(): boolean {
    return !!this.part && this.t >= this.part.meta.duration - 1e-3;
  }

  play(part: ScenePart, o: { from?: number } = {}): void {
    this.part = part;
    this.t = o.from ?? 0;
  }

  extraFart(): void {
    // A run's follow-up: a sound and a cloud in the real player.
  }

  update(dt: number): void {
    if (this.part && !this.paused) this.t = Math.min(this.part.meta.duration, this.t + dt);
  }
}

function library(): ClipSet {
  const clips = new Map<string, AnimationClip>();
  const meta: Record<string, ClipMeta> = {};
  const add = (name: string, m: ClipMeta): void => {
    for (const who of ['him', 'her', 'camera']) clips.set(`${name}/${who}`, { name: `${name}/${who}` } as AnimationClip);
    meta[`${name}/him`] = m;
  };
  add('setup', { duration: 3 });
  for (let i = 0; i < 6; i++) add(`beat${i}`, { duration: 6, fartAt: 1.5, reachAt: 2.6, ...(i === 5 ? { faintCutAt: 4, smirkAt: 6.5 } : {}) });
  return { name: 'positions-test', clips, meta };
}

/** His meter after one fart in the middle of the bar has reached him (Iron nose: no faint on the way). */
function oneFart(position: PositionId): number {
  const save = newSave({ him: DEFAULT_LOOK, tolerance: 'iron', dress: 'dressed', seed: 1 });
  game.set({ phase: 'session', paused: false, save: { ...save, meter: 0, girls: { ...save.girls, sophie: { ...save.girls.sophie, gas: 100, flavour: null } } } });
  useSessionUi.setState({ result: null, passedOut: false, lastHit: null });
  input.endFrame();
  const run = new LeanSessionRun(new FakePlayer() as unknown as ScenePlayer, library(), { situation: 'dinner', position, girls: ['sophie'] }, {}, 7);
  run.start();
  let pressed = false;
  let beat = false;
  for (let i = 0; i < 30 * 14; i++) {
    const ui = useSessionUi.getState();
    // Back at the bar after the beat (its fart has reached him by then): done.
    if (beat && ui.phase === 'aim') break;
    if (pressed && ui.phase !== 'aim') beat = true;
    if (!pressed && ui.phase === 'aim' && Math.abs(ui.cursor - 0.5) < 0.015) {
      input.press('Space');
      pressed = true;
    }
    run.frame(1 / 30);
  }
  expect(pressed).toBe(true);
  return run.meterNow;
}

beforeEach(() => input.endFrame());

describe('the fart box and all fours (W5)', () => {
  const req = (o: Partial<SessionRequest>): SessionRequest => ({ situation: 'want_more', position: 'floor_facesit', girls: ['sophie'], ...o });

  it('plays the fart box in the box set for his body, with her line', () => {
    const p = leanPosition('fart_box', req({ position: 'fart_box', room: 'bedroom' }));
    expect(p.id).toBe('fart_box');
    expect(p.set({ ...DEFAULT_LOOK, body: 'built' })).toBe('session-box-built');
    expect(p.startLine?.key).toBe('box_start');
  });

  it('plays all fours in the closet, on the floor in the rooms of the floor face-sit', () => {
    const closet = leanPosition('all_fours', req({ situation: 'hide_seek', position: 'all_fours', room: 'bedroom' }));
    expect(closet.set(DEFAULT_LOOK)).toBe(`session-closet-${DEFAULT_LOOK.body}`);
    expect(leanPosition('all_fours').set(DEFAULT_LOOK)).toBe(`session-closet-${DEFAULT_LOOK.body}`);
    const look = { ...DEFAULT_LOOK, body: 'fit' as const };
    for (const [room, set] of [['living', 'session-fours-fit'], ['kitchen', 'session-fours-kitchen-fit']] as const) {
      const r = req({ position: 'all_fours', room });
      expect(leanPosition('all_fours', r).set(look, r)).toBe(set);
    }
    expect(foursSet({ ...DEFAULT_LOOK, body: 'skinny' }, 'rug')).toBe('session-fours-skinny');
  });
});

describe('the stink model\'s strength per position in the lean session', () => {
  it('the real sit on the couch is the stinkiest, behind the chair the mildest of the three', () => {
    const couch = oneFart('couch_sit');
    const floor = oneFart('floor_facesit');
    const chair = oneFart('behind_chair');
    expect(couch).toBeGreaterThan(floor);
    expect(floor).toBeGreaterThan(chair);
    // 1.7 against 1.0 per fart (the chair's small build-up adds a little on top of its share).
    expect(couch / chair).toBeGreaterThan(1.4);
    expect(couch / chair).toBeLessThan(1.75);
  });
});
