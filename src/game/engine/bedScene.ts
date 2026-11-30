// Bedtime on the lean runtime (the user, 2026-11-30; core/bedScene.ts, scene/bedtimeScenes.ts, baked as `cut-bed-<body>`):
// at night she asks whether he comes to bed or stays up (by herself once a night, or at the bed: engine/bedtime.ts). To bed:
//   the charger  in bed under the duvet she sends him to look for her charger; he crawls about under it, ends up at her
//                hips, she farts on him, will not let him out, farts again (a brown one that fills the blanket), and the
//                dutch oven session goes on from there, both flat on their stomachs
//   the pillow   no duvet: he lies down beside her, "your pillow is this one", his face flat on her butt, she ate a lot
//                today, and the session goes on from there
// After the session the night passes. The flow's pieces it needs are handed in (flow.ts). No React.
import { Vector3 } from 'three';
import {
  ASK_CHOICES, type BedNight, bedNight, CHARGER_CHOICES, gassiest, LINES, NIGHT_GAS, nightOf, NO_CHARGER, rewardLine, sorryLine, STINK_CHOICES,
} from '../core/bedScene.ts';
import type { SessionOutcome, SessionRequest } from '../core/contracts.ts';
import type { SaveState } from '../core/types.ts';
import type { BedtimeName } from '../scene/bedtimeScenes.ts';
import { input } from '../world/input.ts';
import { game } from '../world/store.ts';
import { say } from './bareQuestion.ts';
import { type BedLens, BED_LOOKS, BED_SHOTS, type BedShot, lensAt } from './bedShots.ts';
import type { LeanCharacter } from './character.ts';
import { type ClipSet, clipOf, clipSet } from './clips.ts';
import { sleepNight } from './dayEnd.ts';
import { fadeTo } from './fade.ts';
import { dutchFlat } from './positions/bedPillow.ts';
import { Duvet, type DuvetMeta } from './positions/duvet.ts';
import { DuvetTrack, type DuvetTrackMeta } from './positions/duvetTrack.ts';
import type { PositionStage } from './positions/types.ts';
import type { LeanRoam } from './roam.ts';
import { type ScenePart, ScenePlayer } from './scenePlayer.ts';
import type { FrameHook, LeanWorld } from './world.ts';

/** What the flow hands in. */
export interface BedDeps {
  w: LeanWorld;
  roam: LeanRoam;
  setHook(fn: FrameHook | null): void;
  setPlayer(p: ScenePlayer): void;
  /** Him and her in this stage's clothes. */
  dress(stage: 'roam' | 'session'): Promise<LeanCharacter>;
  resume(at: { x: number; z: number; yaw: number }, activity?: 'phone' | 'tv'): void;
  /** This free roam is still the one that is on. */
  still(): boolean;
  /** The session straight from the scene (no intro of its own), with what the scene set up. */
  start(req: SessionRequest, from: SceneStart): Promise<SessionOutcome>;
}

/** A session that goes on from a scene: its stage as it is (the duvet with the gas under it), and what to do as it takes over. */
export interface SceneStart {
  stage?: PositionStage | null;
  cloud?: ScenePlayer['fartCloud'];
  onBegin(): void;
}

const DIP = 0.45;
/** Free roam beside the bed. */
const BESIDE = { x: 0.95, z: 1.7, yaw: -120 };
/** His meter after her two farts in the scenes. */
const FIRST_STINK = 8;
const BROWN_STINK = 14;

let askedNight: number | null = null;
interface Bedtime {
  scene: Scene | null;
}

/** The bedtime that is on (its scene once loaded), or null. */
let current: Bedtime | null = null;

/** A scene of bedtime is on (the trigger waits). */
export const bedSceneOn = (): boolean => current !== null;
export const askedThisNight = (): number | null => askedNight;

/** Bedtime left in the middle (another game, another scenario, the title): its duvet gone, its story never goes on. */
export function dropBedScene(): void {
  if (!current) return;
  current.scene?.leave();
  current = null;
  void fadeTo(0, 0.2);
}

/** Goes on only while this bedtime is the one that is on. */
function guard<T>(p: Promise<T>): Promise<T> {
  const me = current;
  return p.then((v) => (me === current ? v : new Promise<T>(() => undefined)));
}

const wait = (s: number): Promise<void> => new Promise((r) => window.setTimeout(r, s * 1000));
const dip = (opacity: 0 | 1, seconds = DIP): Promise<void> => guard(fadeTo(opacity, seconds));

/** Her line with choices in the dialog box; resolves with the pick. */
function ask(text: string, choices: ReadonlyArray<{ id: string; label: string }>): Promise<string> {
  return guard(new Promise((resolve) => {
    const onPick = (id: string): void => {
      game.set({ dialog: null });
      resolve(id);
    };
    game.set({ dialog: { speaker: 'Sophie', text, choices: choices.map((c) => ({ id: c.id, label: c.label })), onPick } });
  }));
}

/** Her line alone for `seconds`. */
function tell(text: string, seconds: number): Promise<void> {
  say('Sophie', text, seconds);
  return guard(wait(seconds));
}

const meterUp = (by: number): void => game.patchSave((s) => ({ ...s, meter: Math.min(95, s.meter + by) }));

class Scene {
  readonly player: ScenePlayer;
  private shots: readonly BedShot[] = [];
  private fixed: BedLens | null = null;
  private loop: { from: number; to: number } | null = null;
  private marks: Array<{ t: number; done: () => void }> = [];
  private track: DuvetTrack | null = null;
  private duvet: Duvet | null = null;
  stage: PositionStage | null = null;
  private handed = false;

  constructor(private readonly d: BedDeps, private readonly him: LeanCharacter, private readonly set: ClipSet) {
    this.player = new ScenePlayer(d.w, him, d.w.sophie!);
    d.setPlayer(this.player);
  }

  /** The frame hook while the scenes play. */
  readonly frame = (dt: number): void => {
    if (game.get().paused) {
      input.endFrame();
      return;
    }
    const p = this.player;
    if (!p.part) return;
    if (this.loop) {
      // To and fro over a window of still breathing while a question waits (no jump at a seam).
      if (p.t >= this.loop.to - 0.02) p.speed = -1;
      else if (p.t <= this.loop.from + 0.02) p.speed = 1;
    }
    const lens = this.fixed ?? (this.shots.length ? lensAt(this.shots, p.t) : null);
    p.lens = lens ? { eye: new Vector3(...lens.eye), target: new Vector3(...lens.target), fov: lens.fov } : null;
    p.update(dt);
    this.track?.at(p.t);
    this.duvet?.frame(dt);
    this.stage?.frame?.(dt);
    const t = p.t;
    this.marks = this.marks.filter((m) => {
      if (t < m.t - 1e-3) return true;
      m.done();
      return false;
    });
    input.endFrame();
  };

  meta(name: BedtimeName): { duration: number; marks: Record<string, number>; duvet?: DuvetMeta; duvetTrack?: DuvetTrackMeta } {
    return this.set.meta[`${name}/him`] as unknown as ReturnType<Scene['meta']>;
  }

  /** Plays one of the baked scenes. */
  play(name: BedtimeName): void {
    const part: ScenePart = {
      name, him: clipOf(this.set, `${name}/him`), her: clipOf(this.set, `${name}/her`), camera: clipOf(this.set, `${name}/camera`), pov: null, meta: this.set.meta[`${name}/him`]!,
    };
    this.start(part, BED_SHOTS[name], null);
  }

  private start(part: ScenePart, shots: readonly BedShot[], fixed: BedLens | null, o: Parameters<ScenePlayer['play']>[1] = {}): void {
    this.loop = null;
    this.shots = shots;
    this.fixed = fixed;
    this.player.speed = 1;
    this.player.pov = false;
    const lens = fixed ?? (shots.length ? lensAt(shots, 0) : null);
    this.player.lens = lens ? { eye: new Vector3(...lens.eye), target: new Vector3(...lens.target), fov: lens.fov } : null;
    this.player.play(part, o);
  }

  /** A part of a session's library (its own cameras, or a fixed look). */
  library(set: ClipSet, name: string, o: { kind?: string; answer?: 'gag' | 'protest'; lens?: BedLens } = {}): void {
    const part: ScenePart = {
      name, him: clipOf(set, `${name}/him`), her: clipOf(set, `${name}/her`), camera: clipOf(set, `${name}/camera`), pov: set.clips.get(`${name}/pov`) ?? null, meta: set.meta[`${name}/him`]!,
    };
    this.start(part, [], o.lens ?? null, { ...(o.kind ? { kind: o.kind } : {}), ...(o.answer ? { answer: o.answer } : {}) });
    if (!o.kind) this.loop = { from: 0.1, to: part.meta.duration - 0.1 };
  }

  look(lens: BedLens | null): void {
    this.fixed = lens;
  }

  /** Holds the scene in this window while a question waits. */
  hold(from: number, to: number): void {
    this.loop = { from, to };
  }

  /** Resolves at scene second `t`. */
  until(t: number): Promise<void> {
    return guard(new Promise((done) => this.marks.push({ t, done })));
  }

  /** A duvet of its own (left meanwhile: taken away again). */
  private async shown<T extends { remove(): void }>(p: Promise<T>, take: (d: T) => void): Promise<void> {
    const me = current;
    const d = await p;
    if (me === current) take(d);
    else d.remove();
    await guard(Promise.resolve());
  }

  cover(meta: DuvetMeta): Promise<void> {
    return guard(this.shown(Duvet.show(this.d.w, meta), (d) => {
      this.duvet = d;
    }));
  }

  moving(meta: DuvetTrackMeta): Promise<void> {
    return guard(this.shown(DuvetTrack.show(this.d.w, meta), (d) => {
      this.track = d;
    }));
  }

  /** The dutch oven's own stage (the session's duvet, her farts trapped under it). */
  async under(set: ClipSet): Promise<void> {
    const me = current;
    const stage = (await dutchFlat.enter?.({ world: this.d.w, set, player: this.player })) ?? null;
    if (me !== current) stage?.leave();
    else this.stage = stage;
    await guard(Promise.resolve());
  }

  uncover(): void {
    this.duvet?.remove();
    this.duvet = null;
    this.track?.remove();
    this.track = null;
  }

  /** The session takes the stage over (the duvet stays as it is, the gas under it). */
  handOver(): { stage: PositionStage | null; cloud: ScenePlayer['fartCloud'] } {
    const out = { stage: this.stage, cloud: this.player.fartCloud };
    this.handed = true;
    return out;
  }

  leave(): void {
    this.uncover();
    if (this.handed) this.stage = null;
    this.stage?.leave();
    this.stage = null;
    this.player.lens = null;
  }
}

/** Her question at night: to bed or not. `auto`: she asks by herself (staying up puts him back where he was). */
export async function bedtimeScene(d: BedDeps, o: { auto?: boolean; night?: BedNight } = {}): Promise<void> {
  const save = game.get().save;
  if (!save || current || game.get().phase !== 'roam' || !d.w.him || !d.w.sophie) return;
  const me: Bedtime = { scene: null };
  current = me;
  askedNight = nightOf(save.time);
  const back = o.auto ? { x: d.roam.player.x, z: d.roam.player.z, yaw: (d.roam.player.yaw * 180) / Math.PI } : BESIDE;
  let scene: Scene | null = null;
  try {
    d.roam.active = false;
    d.roam.girls.household.freeze();
    game.set({ phase: 'cutscene', prompt: null, dialog: null, fast: false });
    const [set] = await guard(Promise.all([clipSet(`cut-bed-${save.him.body}`), fadeTo(1, DIP)]));
    scene = new Scene(d, d.w.him, set);
    me.scene = scene;
    d.w.him.setVisible(true);
    d.w.sophie.setVisible(true);
    d.w.him.clearFaces();
    d.w.sophie.clearFaces();
    d.setHook(scene.frame);
    if (!o.night) {
      scene.play('ask');
      void fadeTo(0, DIP);
      const m = scene.meta('ask').marks;
      await scene.until(m.line!);
      scene.hold(m.loopFrom!, m.loopTo!);
      const pick = await ask(LINES.ask, ASK_CHOICES);
      if (pick !== 'bed') {
        await tell(LINES.up, 1.8);
        await dip(1);
        leave(d, scene, back, 'tv');
        void fadeTo(0, DIP);
        return;
      }
    }
    const now = game.get().save ?? save;
    if (now.girls.sophie.gas < NIGHT_GAS) {
      await tell(LINES.empty, 2.6);
      await dip(1);
      leave(d, scene, BESIDE);
      void fadeTo(0, DIP);
      await sleepNight();
      return;
    }
    await dip(1);
    // Under the duvet and on the bed: the session's clothes.
    await guard(d.dress('session'));
    const request = (o.night ?? bedNight(now)) === 'charger' ? await charger(scene) : await pillow(scene, now);
    if (!request) {
      await dip(1);
      await guard(d.dress('roam'));
      leave(d, scene, BESIDE);
      void fadeTo(0, DIP);
      await sleepNight();
      return;
    }
    const done = scene;
    const { stage, cloud } = done.handOver();
    scene = null;
    // The session has it from here; the night passes after it (not in free play: there the scenario is over).
    const played = d.start(request, { stage, cloud, onBegin: () => done.leave() });
    current = null;
    await played;
    if (!game.get().freePlay && d.still()) await sleepNight();
  } catch (error) {
    if (current !== me) return;
    console.error('bedtime scene', error);
    scene?.leave();
    await d.dress('roam').catch(() => undefined);
    d.resume(back);
    void fadeTo(0, DIP);
    game.toast('She yawns and leaves it there.', 2.5);
  } finally {
    if (current === me) current = null;
  }
}

function leave(d: BedDeps, scene: Scene, at: { x: number; z: number; yaw: number }, activity: 'phone' | 'tv' = 'phone'): void {
  scene.leave();
  game.set({ dialog: null });
  d.resume(at, activity);
}

/** The charger: resolves with the session's request, or null when he would not look. */
async function charger(scene: Scene): Promise<SessionRequest | null> {
  const save = game.get().save!;
  const flat = clipSet(dutchFlat.set(save.him));
  const meta = scene.meta('charger');
  scene.play('charger');
  if (meta.duvet) await scene.cover(meta.duvet);
  void fadeTo(0, DIP);
  await scene.until(meta.marks.line!);
  scene.hold(meta.marks.loopFrom!, meta.marks.loopTo!);
  if ((await ask(LINES.charger, CHARGER_CHOICES)) === 'no') {
    await tell(LINES.lazy, 1.8);
    return null;
  }
  // He goes under (a dip while he turns round): the bump travels down the bed.
  await dip(1, 0.3);
  scene.uncover();
  const crawl = scene.meta('crawl');
  scene.play('crawl');
  if (crawl.duvetTrack) await scene.moving(crawl.duvetTrack);
  void fadeTo(0, 0.3);
  await scene.until(crawl.marks.line!);
  say('Sophie', LINES.down, 2.4);
  await scene.until(crawl.marks.warm!);
  say('Sophie', LINES.warm, 2.2);
  await scene.until(crawl.duration - 0.05);
  // At her hips under it, his face on her: the session's own place, its duvet, and her first one.
  const set = await guard(flat);
  await dip(1, 0.3);
  scene.uncover();
  await scene.under(set);
  scene.library(set, 'beat3', { kind: 'long', answer: 'gag' });
  void fadeTo(0, 0.3);
  await scene.until(5.4);
  meterUp(FIRST_STINK);
  scene.library(set, 'setup', { lens: BED_LOOKS.herFace });
  await ask(sorryLine(gassiest(save.girls.sophie, save.time)), STINK_CHOICES);
  scene.look(BED_LOOKS.both);
  await ask(LINES.out, NO_CHARGER);
  scene.look(BED_LOOKS.herFace);
  await tell(LINES.night, 2.4);
  // The parting shot: a brown one, and it fills the blanket.
  const cloud = scene.player.fartCloud;
  if (cloud) scene.player.fartCloud = (_kind, size) => cloud('brown', size * 1.3);
  scene.library(set, 'beat4', { kind: 'deadly', answer: 'protest' });
  await scene.until(6.2);
  if (cloud) scene.player.fartCloud = cloud;
  meterUp(BROWN_STINK);
  scene.library(set, 'setup', { lens: BED_LOOKS.wide });
  return { situation: 'bedtime', position: 'dutch_flat', girls: ['sophie'] };
}

/** "Your pillow is this one": resolves with the session's request. */
async function pillow(scene: Scene, save: SaveState): Promise<SessionRequest> {
  const a = scene.meta('pillow_in').marks;
  scene.play('pillow_in');
  void fadeTo(0, DIP);
  await scene.until(a.line1!);
  say('Sophie', LINES.pillow, a.line2! - a.line1! - 0.4);
  await scene.until(a.line2!);
  say('Sophie', rewardLine(gassiest(save.girls.sophie, save.time) !== null), a.end! - a.line2! - 0.3);
  await scene.until(a.end! - 0.05);
  const b = scene.meta('pillow_down').marks;
  scene.play('pillow_down');
  await scene.until(b.line3!);
  say('Sophie', LINES.ate, 3.0);
  await scene.until(b.fart! + 2.5);
  meterUp(FIRST_STINK);
  await scene.until(b.end! - 0.05);
  scene.hold(b.end! - 1.2, b.end! - 0.05);
  return { situation: 'bedtime', position: 'bed_pillow', girls: ['sophie'] };
}

