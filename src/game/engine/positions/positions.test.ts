// The lean runtime's positions (W3): the registry's sets per his body, the place a baked set names, and the stink model's
// strength each position gives in the lean session (docs/GAME_PLAN.md §7.1: the real sit 1.7, behind the chair 1.0 with
// a low build-up; the floor's squat 1.5).
import type { AnimationClip } from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PositionId } from '../../core/contracts.ts';
import { DEFAULT_LOOK, newSave } from '../../core/save.ts';
import { input } from '../../world/input.ts';
import { useSessionUi } from '../../world/sessionUi.ts';
import { game } from '../../world/store.ts';
import type { ClipMeta } from '../assets.ts';
import type { ClipSet } from '../clips.ts';
import type { ScenePart, ScenePlayer } from '../scenePlayer.ts';
import { LeanSessionRun } from '../session.ts';
import { bakedChanges, leanPosition, placeOf, POSITIONS, positionSet, RUG_PLACE } from './index.ts';

/** A set with only its setup meta (what placeOf reads). */
const setWith = (meta: ClipMeta | undefined): ClipSet => ({ name: 'test', clips: new Map(), meta: meta ? { 'setup/him': meta } : {} });

describe('the lean runtime\'s positions', () => {
  it('names each position\'s baked set per his body, the floor face-sit is not in it', () => {
    expect(POSITIONS.map((p) => p.id)).toEqual(['couch_sit', 'behind_chair']);
    expect(positionSet('couch_sit', { ...DEFAULT_LOOK, body: 'built' })).toBe('session-couch_sit-built');
    expect(positionSet('behind_chair', DEFAULT_LOOK)).toBe(`session-behind_chair-${DEFAULT_LOOK.body}`);
    expect(positionSet('floor_facesit', DEFAULT_LOOK)).toBeNull();
    expect(leanPosition('fart_box')).toBeNull();
    // The couch hides its baked throw pillows and lifts their shadow on its fabric; the others change nothing.
    expect(bakedChanges('couch_sit')).toEqual({ hide: ['living:throw_pillows_01'], lift: ['living:fabric'] });
    expect(bakedChanges('behind_chair')).toEqual({ hide: [], lift: [] });
    expect(bakedChanges('floor_facesit')).toEqual({ hide: [], lift: [] });
  });

  it('reads where free roam picks up from the set (the rug\'s when the set says nothing)', () => {
    expect(placeOf(setWith(undefined))).toEqual(RUG_PLACE);
    expect(placeOf(setWith({ duration: 2 }))).toEqual(RUG_PLACE);
    expect(placeOf(setWith({ duration: 2, after: { x: -2.6, z: -1.7, yaw: 90 }, afterActivity: 'cook' }))).toEqual({ at: { x: -2.6, z: -1.7, yaw: 90 }, activity: 'cook' });
    // An activity the lean free roam does not stage sends her to the couch.
    expect(placeOf(setWith({ duration: 2, after: { x: -3.6, z: 2.6, yaw: -90 }, afterActivity: 'eat' }))).toEqual({ at: { x: -3.6, z: 2.6, yaw: -90 }, activity: 'tv' });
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
