// Free roam on the lean runtime (docs/GAME_PLAN.md §4.1; GAME_BATCHES E1 step 4): mouse look, V for POV (never with
// Bare: free roam is never Bare anyway), WASD for him (world/player.ts: the walk clips at their pace, the nav grid's
// slide, never through her), the roam camera (world/gameCamera.ts: over his shoulder, pulled in by the house's BVH,
// inside his room), Sophie's day (sophie.ts), the game clock (one game minute a second: digestion, regen, his meter's
// drain, the fridge's morning), her farts during an activity (core/farts.ts: the cloud, a deep sound, a smirk, the
// Sniff prompt for SNIFF_WINDOW), and E: the fridge, giving her the food, talking. Same prompts and labels as the studio
// runtime's world/interact.ts (the smoke check waits for them). W1: the upstairs. He is on a storey (`level`); E at the
// stairs takes him to the other one (engine/stairs.ts: a fade); the walking grid, the camera's floor and ceiling and
// the rooms it keeps inside are that storey's. Sophie lives on the ground floor: upstairs she is hidden (unless her
// room is drawn, seen down the stairwell), she does not fart and there is nothing to say to her.
import { Vector3 } from 'three';
import { MINUTES_PER_SECOND } from '../core/clock.ts';
import type { FartGirlId, GirlId } from '../core/contracts.ts';
import { povAllowed } from '../core/dress.ts';
import { afterRoamFart, rollFart } from '../core/farts.ts';
import { advance, dayRestock, restock, withGirl } from '../core/gas.ts';
import { kindFor } from '../core/bar.ts';
import { rand, type Rand } from '../core/random.ts';
import type { HitZone } from '../core/stink.ts';
import { STORM_GAS } from '../core/talk.ts';
import type { SaveState } from '../core/types.ts';
import { FOODS } from '../data/foods.ts';
import { GIRLS } from '../data/girls.ts';
import { HIM_START } from '../data/house.ts';
import { CEILING, type Level, LEVEL_Y } from '../data/upstairs.ts';
import { setWaitHook } from '../world/freePlayUi.ts';
import { GameCamera } from '../world/gameCamera.ts';
import { input } from '../world/input.ts';
import { IDLE_CLIP, Player, SNEAK_CLIP } from '../world/player.ts';
import { playSettings } from '../world/playSettings.ts';
import { game } from '../world/store.ts';
import { setTalkFartHook, talkTo } from '../world/talk.ts';
import { reachScore } from '../world/reach.ts';
import { playFart, playSound } from './audio.ts';
import type { LeanCharacter } from './character.ts';
import { type ClipSet, clipOf } from './clips.ts';
import { CLOUD_FRAME, type FartFrom } from './clouds.ts';
import type { LeanGirl } from './girl.ts';
import { type FartPerformer, RoamFarts } from './roamFart.ts';
import { type FartSource, giveFood, RoamGirls } from './roamGirls.ts';
import { LeanSophie } from './sophie.ts';
import { StairsTransit } from './stairs.ts';
import type { LeanWorld } from './world.ts';

// The user: "keep that line of stink coming from the back hips for a while, and i can still click stink on it" (GAME_FEEDBACK 4):
// the Sniff prompt stays this long; she waits standing (held) meanwhile.
export const SNIFF_WINDOW = 14;
/** Seconds between the cloud's puffs while a fart sounds. */
const PUFF_EVERY = 0.6;
/** The clock's speed while T is held (one game hour in five seconds). */
const FAST_FORWARD = 12;
/** The longest "Wait for gas" skip, in game minutes. */
const WAIT_MAX = 360;
const FRIDGE = { x: -7.42, z: -4.25 };
const NEAR_FRIDGE = 1.3;
const NEAR_HER = 1.7;
const EAT_SECONDS = 6;
const RESTOCKED = ['Someone went shopping. The fridge is full again.', 'A delivery. The fridge is full again.', 'The fridge is full again.'];
/** How much free space the roam camera's lens wants around it (m): less than the 0.15 m it keeps from the walls. */
const LENS_ROOM = 0.1;
/**
 * The upper floor loads in the background when he walks toward the stairs (the corridor, the entrance hall) or after
 * this many seconds of free roam: the first load stays the ground floor.
 */
const UPSTAIRS_AFTER = 20;
const NEAR_STAIRS: ReadonlySet<string> = new Set(['corridor', 'entrance']);
const rad = (d: number): number => (d * Math.PI) / 180;

export interface LastFart {
  /** E2A: who farted (Sophie when missing). */
  girl?: FartGirlId;
  /** Her spot's key (data/activities.ts), when she was at one. */
  spot?: string | null;
  /** She had got up from her seat for it (the Sniff cut scene's standing couch staging). */
  stood?: boolean;
  /** Its kind: a deadly one makes him cough in the Sniff (GAME_FEEDBACK 6). */
  kind?: string;
  at: number;
  activity: string;
  x: number;
  z: number;
  yaw: number;
}

export class LeanRoam {
  readonly player: Player;
  readonly camera: GameCamera;
  readonly sophie: LeanSophie;
  /** E2A: the sister and the friends (engine/household.ts through roamGirls.ts). */
  readonly girls: RoamGirls;
  private carry = 0;
  private sniffLeft = 0;
  private lastFartTime = -999;
  private readonly r: Rand;
  private readonly eye = new Vector3();
  lastFart: LastFart | null = null;
  /** F on the Sniff prompt (the cut scene, set by the app). */
  onSniff: (() => void) | null = null;
  active = false;
  /** No random farts (the tutorial stages hers: engine/tutorial.ts). */
  calm = false;
  /** The Sniff prompt stays up until he sniffs (the tutorial waits for F). */
  holdSniff = false;
  /** The storey he is on (0 the ground floor, 1 upstairs). */
  level: Level = 0;
  readonly stairs: StairsTransit;
  /** Her random farts: what she says first, one of the ways she has, her getting up for his nose. */
  readonly farts: RoamFarts;
  /** Seconds of free roam so far (the upper floor loads after UPSTAIRS_AFTER, or sooner near the stairs). */
  private played = 0;
  private upstairsAsked = false;
  /** More things E does where he stands (W4: the bed at bedtime), after Sophie's and the fridge's: a label and the use. */
  readonly spots: Array<(at: { x: number; z: number }, time: number) => { label: string; use: () => void } | null> = [];

  constructor(private readonly w: LeanWorld, readonly him: LeanCharacter, private readonly himSet: ClipSet, save: SaveState) {
    this.player = new Player(HIM_START.at[0], HIM_START.at[2], rad(HIM_START.yaw));
    this.camera = new GameCamera(rad(HIM_START.yaw));
    this.sophie = new LeanSophie(w.sophie!, w.sophieSet!, save.seed);
    this.r = rand(save.seed ^ 0x5bd1e995);
    this.sophie.place('cook', save.time);
    this.girls = new RoamGirls(w, {
      time: () => game.get().save?.time ?? 0,
      him: () => ({ x: this.player.x, z: this.player.z }),
      sophie: () => ({ x: this.sophie.x, z: this.sophie.z, spot: this.sophie.spotKey, shown: !!w.sophie?.group.visible }),
    }, save.seed);
    this.farts = new RoamFarts({
      r: this.r,
      release: (src, quiet) => this.release(src, 'normal', quiet),
      free: () => this.active && this.level === 0 && !this.stairs.busy && !game.get().dialog && !game.get().fridgeOpen && game.get().phase === 'roam',
      stink: (src) => this.hipStink(src, this.lastFart?.kind ?? 'puff'),
    });
    this.sophie.spotTaken = (key) => this.girls.household.taken(key);
    this.stairs = new StairsTransit(() => w.renderer.canvas.parentElement ?? document.body);
    // A new game or Continue starts on the ground floor (the house may still show the upper floor from before).
    w.house?.setLevel(0);
    him.floorY = 0;
    him.play(clipOf(himSet, 'idle'), { fade: 0 });
    // The end of a talk with gas (world/talk.ts): she gets up, turns her back to him and farts.
    setTalkFartHook((girl) => (girl === 'sophie' ? this.talkFart() : this.talkFartBy(girl)));
    // The HUD's "Wait for gas" (the user: "there are times where i just wait for sophie or others to get gas").
    setWaitHook(() => this.waitForGas());
  }

  /**
   * Skips ahead (10 game minutes at a time, up to WAIT_MAX) until Sophie has gas for a storm, digesting what she ate;
   * a toast says how long it took, or that she needs food first.
   */
  waitForGas(): void {
    let save = game.get().save;
    if (!save) return;
    if (save.girls.sophie.gas >= STORM_GAS) {
      game.toast('Sophie already has gas. Go and talk to her (E).', 3.5);
      return;
    }
    let skipped = 0;
    while (skipped < WAIT_MAX && save.girls.sophie.gas < STORM_GAS) {
      save = dayRestock(advance(save, 10), save.time).save;
      skipped += 10;
    }
    game.set({ save });
    const h = Math.floor(skipped / 60);
    const m = skipped % 60;
    const took = `${h ? `${h} h ` : ''}${m ? `${m} min ` : ''}later`.trim();
    game.toast(save.girls.sophie.gas >= STORM_GAS
      ? `${took.charAt(0).toUpperCase()}${took.slice(1)}: Sophie has gas. Talk to her (E).`
      : `${WAIT_MAX / 60} hours later and still no gas: she needs food. The fridge (E).`, 4.5);
  }

  /** Puffs from her hips every PUFF_EVERY seconds for `seconds` (the length of the fart's sound). */
  private keepPuffing(seconds: number, kind: string, src: FartSource): void {
    const here = (): boolean => src.c.group.visible && this.active && game.get().phase === 'roam';
    const puffs = Math.floor(Math.max(0, seconds - 0.4) / PUFF_EVERY);
    for (let i = 1; i <= puffs; i++) {
      window.setTimeout(() => {
        if (here()) this.w.clouds.fart(this.fartFrom(src), kind, 0.5, 0);
      }, (0.35 + i * PUFF_EVERY) * 1000);
    }
  }

  /** A girl is about to fart (she has said something), or is getting up for him. */
  get farting(): boolean {
    return this.farts.busy;
  }

  /** She farts now (free play, the dev hooks): seated, she gets up first. */
  fartNow(zone: HitZone = 'strong'): void {
    if (this.sophie.seated) this.sophie.standToFart(this.player, () => this.fart(zone));
    else this.fart(zone);
  }

  private clipFor(id: string): string {
    return id === IDLE_CLIP ? 'idle' : id === SNEAK_CLIP ? 'sneak' : 'walk';
  }

  /** One frame of free roam (the world's frame hook while the phase is roam). */
  frame(rawDt: number): void {
    const g = game.get();
    if (!this.active || g.phase !== 'roam') return;
    const dt = Math.min(rawDt, 0.1);
    const save = g.save;
    if (!save) return;
    if (g.paused) {
      input.mouse();
      input.endFrame();
      return;
    }
    const holding = !!g.dialog || g.fridgeOpen || this.stairs.busy;
    const mouse = input.mouse();
    const look = playSettings();
    if (!holding) this.camera.turn(mouse.dx * look.mouse, mouse.dy * look.mouse, look.invertY);
    if (!holding && input.take('KeyV')) {
      if (this.camera.mode === 'third' && povAllowed(save.dress, 'roam')) this.camera.mode = 'pov';
      else this.camera.mode = 'third';
      game.set({ camMode: this.camera.mode });
    }
    const forward = holding ? 0 : (input.isHeld('KeyW') || input.isHeld('ArrowUp') ? 1 : 0) - (input.isHeld('KeyS') || input.isHeld('ArrowDown') ? 1 : 0);
    const right = holding ? 0 : (input.isHeld('KeyD') || input.isHeld('ArrowRight') ? 1 : 0) - (input.isHeld('KeyA') || input.isHeld('ArrowLeft') ? 1 : 0);
    const sneak = input.isHeld('ShiftLeft') || input.isHeld('ShiftRight');
    const p = this.player;
    const house = this.w.house!;
    this.played += dt;
    if (!this.upstairsAsked && (this.played > UPSTAIRS_AFTER || NEAR_STAIRS.has(house.roomAt(p.x, p.z, 0)?.id ?? ''))) {
      this.upstairsAsked = true;
      void this.ensureLevel(1);
    }
    const floorY = LEVEL_Y[this.level];
    const downstairs = this.level === 0;
    const speedOf = (clip: string): number => (this.himSet.meta[this.clipFor(clip)]?.speed as number | undefined) ?? 1.4;
    const others = downstairs ? [{ x: this.sophie.x, z: this.sophie.z }, ...this.girls.others()] : [];
    const changed = p.update(dt, { forward, right, sneak, camYaw: this.camera.yaw }, house.navOf(this.level), speedOf, this.camera.mode === 'pov', others);
    if (changed) this.him.play(clipOf(this.himSet, this.clipFor(p.clip)), { fade: 0.2, speed: p.rate });
    this.him.group.position.set(p.x, floorY, p.z);
    this.him.floorY = floorY;
    this.him.group.rotation.set(0, p.yaw, 0);
    this.him.setVisible(this.camera.mode !== 'pov');
    this.clock(dt);
    this.farts.tick(dt);
    const held = !!game.get().dialog || game.get().prompt?.kind === 'sniff' || this.farts.busy;
    this.sophie.held = held;
    // Her walks are on the ground floor: upstairs he is never in her way.
    this.sophie.tick(dt, game.get().save?.time ?? 0, house.nav, downstairs ? { x: p.x, z: p.z } : { x: 1e4, z: 1e4 });
    this.girls.tick(dt, () => held);
    this.him.update(dt);
    this.w.sophie!.update(dt);
    CLOUD_FRAME.pov.value = this.camera.mode === 'pov' ? 1 : 0;
    this.camera.apply(this.w.camera, dt, {
      x: p.x, z: p.z, moving: p.moving, eye: this.him.eyePosition(this.eye),
      collide: (from, to) => house.clearDistance(from, to),
      bodies: downstairs ? [{ id: 'sophie', x: this.sophie.x, z: this.sophie.z, radius: 0.42, height: 1.8 }, ...this.girls.bodies()] : [],
      rooms: house.rects, floorY, ceiling: CEILING, room: (at) => house.roomAround(at, LENS_ROOM),
    });
    // Only the rooms the lens sees through the openings are drawn (a view across the house drew every room).
    house.cull(this.w.camera, { x: p.x, z: p.z });
    // A girl the lens is inside of (right behind him) is hidden for those frames; upstairs she shows only when her room
    // is drawn (seen down the stairwell).
    this.w.sophie!.setVisible(downstairs ? !this.camera.blocking.includes('sophie') : !!house.roomAt(this.sophie.x, this.sophie.z, 0)?.object.visible);
    this.girls.visibility(downstairs, this.camera.blocking, (x, z) => !!house.roomAt(x, z, 0)?.object.visible);
    this.w.focus.set(p.x, floorY + 1, p.z);
    this.interact();
    input.endFrame();
  }

  /** The game clock: digestion, regen, his meter, the morning restock; her farts; the prompt and the toast running out. */
  private clock(dt: number): void {
    // Fast-forward (T held): the clock runs FAST_FORWARD times faster; not over a dialog, the fridge or her Sniff prompt.
    const g = game.get();
    const fast = input.isHeld('KeyT') && !g.dialog && !g.fridgeOpen && g.prompt?.kind !== 'sniff';
    if (fast !== g.fast) game.set({ fast });
    this.carry += dt * MINUTES_PER_SECOND * (fast ? FAST_FORWARD : 1);
    const minutes = Math.floor(this.carry);
    if (minutes >= 1) {
      this.carry -= minutes;
      this.pass(minutes);
      this.maybeFart(minutes);
    }
    const prompt = game.get().prompt;
    if (prompt?.kind === 'sniff' && !this.holdSniff) {
      this.sniffLeft -= dt;
      if (this.sniffLeft <= 0) game.set({ prompt: null });
    }
    const toast = game.get().toast;
    if (toast && performance.now() / 1000 > toast.until) game.set({ toast: null });
  }

  /** Game minutes pass: digestion, the morning's fridge, and (GAME_FEEDBACK 5) its restocks during the day, with a toast. */
  private pass(minutes: number): void {
    const before = game.get().save;
    if (!before) return;
    const next = restock(advance(before, minutes));
    const day = this.calm ? { save: next, restocked: false } : dayRestock(next, before.time);
    game.set({ save: day.save });
    if (day.restocked) game.toast(RESTOCKED[Math.floor(this.r() * RESTOCKED.length)]!, 3.5);
  }

  private maybeFart(minutes: number): void {
    const save = game.get().save;
    // Upstairs (or on the stairs) he would neither see nor smell it: she keeps her gas for later.
    if (!save || this.calm || this.farts.busy || this.level !== 0 || this.stairs.busy || game.get().dialog || game.get().prompt?.kind === 'sniff') return;
    if (!this.sophie.free || !rollFart(save.girls.sophie.gas, minutes, save.time - this.lastFartTime, this.r)) {
      // The other girls in the house (E2A): one of them may let one go instead.
      this.girls.roll(minutes, (g) => void this.farts.start(this.performerOf(g)));
      return;
    }
    this.lastFartTime = save.time;
    this.farts.start(this.sophiePerformer());
  }

  /** Sophie as one who farts where she is (engine/roamFart.ts). */
  sophiePerformer(): FartPerformer {
    const s = this.sophie;
    return {
      id: 'sophie', ready: () => s.free, seated: () => s.seated, has: (w) => s.hasWay(w),
      gesture: (w, f) => s.gesture(w, f), stand: (f) => s.standToFart(this.player, f), source: () => this.sophieSource(),
    };
  }

  private performerOf(g: LeanGirl): FartPerformer {
    return {
      id: g.id as FartGirlId, ready: () => g.free, seated: () => g.seated, has: (w) => g.hasWay(w),
      gesture: (w, f) => g.gesture(w, f), stand: (f) => g.fartStanding(f), source: () => this.girls.source(g),
    };
  }

  /**
   * He sniffs a fart she let go in her seat: she gets up first, the stink still on her hips, then `ready` (the cut scene).
   * False when she is not in her seat (she farted standing).
   */
  riseForSniff(ready: () => void): boolean {
    const last = this.lastFart;
    if (!last || last.stood) return false;
    const friend = last.girl && last.girl !== 'sophie' ? this.girls.here(last.girl) : null;
    if (last.girl && last.girl !== 'sophie' && !friend) return false;
    return this.farts.rise(friend ? this.performerOf(friend) : this.sophiePerformer(), () => {
      if (this.lastFart) this.lastFart = { ...this.lastFart, stood: true };
      ready();
    });
  }

  /** The end of a talk (world/talk.ts): she gets up, turns her back to him and farts; the Sniff prompt follows. */
  private talkFart(): boolean {
    const save = game.get().save;
    if (!save) return false;
    const zone: HitZone = save.girls.sophie.gas >= 60 ? 'strong' : 'normal';
    if (!this.sophie.standToFart(this.player, () => this.fart(zone))) this.fart(zone);
    return true;
  }

  /** The end of a talk with another girl (E2A): she gets up (from a seat), turns and farts; false for the sister. */
  private talkFartBy(id: GirlId): boolean {
    const g = this.girls.here(id);
    const save = game.get().save;
    if (!g || !save || id === 'chiara') return false;
    const zone: HitZone = save.girls[id].gas >= 60 ? 'strong' : 'normal';
    if (!this.fartGirl(g, zone)) {
      const src = this.girls.source(g);
      if (src) this.release(src, zone);
    }
    return true;
  }

  /** Another girl farts (E2A): seated, she gets up first and turns to her seat; then the cloud, the sound, the prompt. */
  fartGirl(g: LeanGirl, zone: HitZone): boolean {
    return g.fartStanding(() => {
      const src = this.girls.source(g);
      if (src) this.release(src, zone);
    });
  }

  /** Sophie as a fart source (her hips, her back, her activity's spot). */
  private sophieSource(): FartSource {
    return {
      id: 'sophie', c: this.w.sophie!, back: (out) => (this.sophie.seated ? out.set(0, 0.7, 0) : this.sophie.back(out)), activity: this.sophie.activity, spot: this.sophie.spotKey,
      x: this.sophie.x, z: this.sophie.z, yaw: this.sophie.yaw, stood: this.sophie.mode === 'standing',
    };
  }

  /** Sophie farts now: the cloud at her hips, a deep sound (sometimes a run), a smirk, the Sniff prompt. */
  fart(zone: HitZone = 'normal'): void {
    if (!this.w.sophie) return;
    this.release(this.sophieSource(), zone);
  }

  /** Where a girl's fart comes out: her bottom as she is now; in her seat up behind her (it is under her). His face, his lens. */
  private fartFrom(src: FartSource): FartFrom {
    const f: FartFrom = { at: new Vector3(), dir: new Vector3(), side: new Vector3() };
    src.c.buttPosition(f.at, f.dir, f.side);
    const back = src.back(new Vector3());
    if (back.y > 0.5) {
      f.at.y += 0.1;
      f.dir.set(f.dir.x * 0.5, 0.8, f.dir.z * 0.5).normalize();
    }
    f.face = this.him.eyePosition(new Vector3());
    f.lens = this.camera.mode === 'pov' ? this.w.camera : null;
    return f;
  }

  private hipStink(src: FartSource, kind: string): void {
    this.w.clouds.stink(src.id, (at, back) => {
      if (!src.c.group.visible || !this.active || game.get().phase !== 'roam' || this.level !== 0) return false;
      const f = this.fartFrom(src);
      at.copy(f.at);
      back.copy(f.dir);
      return true;
    }, kind);
  }

  /** A girl's fart (Sophie, or E2A another): the cloud at her hips, a deep sound (sometimes a run), a smirk, the Sniff prompt. */
  release(src: FartSource, zone: HitZone = 'normal', quiet = false): void {
    const save = game.get().save;
    // Upstairs, or on the stairs (the fade): nothing he could see or smell.
    if (!save || this.level !== 0 || this.stairs.busy) return;
    if (src.id === 'sophie') this.lastFartTime = save.time;
    else this.girls.noteFart(src.id, save.time);
    const kind = kindFor(zone, save.girls[src.id].flavour, this.r);
    const run = this.r() < 0.25 ? 2 + (this.r() < 0.35 ? 1 : 0) : 1;
    this.w.clouds.fart(this.fartFrom(src), kind, kind === 'deadly' || kind === 'long' ? 1.3 : 1, 0.35);
    // Her hips smell for a while after it, his Sniff prompt and beyond: a wavy line of stink rising off them.
    this.hipStink(src, kind);
    // The cloud keeps coming from her hips as long as the fart sounds (3 s and more), following her.
    // A sneaky one: one short, low.
    void (quiet ? playSound('fart.short', 0.35, 0.4) : playFart(kind === 'long' || kind === 'deadly', run, 0.35)).then((seconds) => this.keepPuffing(Math.max(quiet ? 1.2 : 0, seconds), kind, src));
    src.c.addFaces([{ expr: 'expr_smirk', start: 0.75, length: 2.6, weight: 0.75 }]);
    game.patchSave((s) => withGirl(s, src.id, afterRoamFart));
    this.lastFart = { girl: src.id, spot: src.spot, at: performance.now() / 1000, activity: src.activity, x: src.x, z: src.z, yaw: src.yaw, stood: src.stood, kind };
    this.sniffLeft = SNIFF_WINDOW;
    game.set({ prompt: { kind: 'sniff', label: 'Sniff', until: performance.now() / 1000 + SNIFF_WINDOW } });
  }

  /** E and F: the fridge, giving her the food, talking, the stairs; the Sniff prompt. */
  private interact(): void {
    const g = game.get();
    if (g.dialog || g.fridgeOpen || this.stairs.busy) return;
    const p = this.player;
    const sniffing = g.prompt?.kind === 'sniff';
    if (sniffing && input.take('KeyF')) {
      game.set({ prompt: null });
      this.onSniff?.();
      return;
    }
    const downstairs = this.level === 0;
    // Who E reaches: Sophie, or (E2A) another girl in the house, whichever he faces more.
    const sophieNear = downstairs && (this.sophie.mode === 'doing' || this.sophie.mode === 'eating') && Math.hypot(p.x - this.sophie.x, p.z - this.sophie.z) < NEAR_HER;
    const other = downstairs ? this.girls.nearest(p, NEAR_HER) : null;
    const target: { id: GirlId; x: number; z: number } | null = sophieNear && (!other || reachScore(p, this.sophie) < reachScore(p, other))
      ? { id: 'sophie', x: this.sophie.x, z: this.sophie.z } : other ? { id: other.id, x: other.x, z: other.z } : null;
    const her = target ?? this.sophie;
    const nearHer = !!target;
    const name = GIRLS[target?.id ?? 'sophie'].name;
    const toFridge = Math.hypot(p.x - FRIDGE.x, p.z - FRIDGE.z);
    const nearFridge = downstairs && toFridge < NEAR_FRIDGE && (!nearHer || reachScore(p, FRIDGE) < reachScore(p, her));
    // The stairs, unless she or the fridge is the nearer thing he faces.
    let stairs = this.stairs.endAt(this.level, p);
    if (stairs && (nearHer || nearFridge) && reachScore(p, stairs.target) >= reachScore(p, nearHer ? her : FRIDGE)) stairs = null;
    let label: string | null = null;
    if (stairs) label = stairs.label;
    else if (nearHer && g.carrying) label = `Give the ${FOODS[g.carrying].name.toLowerCase()} to ${name}`;
    else if (nearFridge) label = 'Open the fridge';
    else if (nearHer) label = `Talk to ${name}`;
    // W4's spots (the bed at bedtime) are on the ground floor.
    const spot = label || !downstairs ? null : this.spots.reduce<ReturnType<LeanRoam['spots'][number]>>((found, f) => found ?? f(p, g.save?.time ?? 0), null);
    if (spot) label = spot.label;
    if (!sniffing) {
      if (label && g.prompt?.label !== label) game.set({ prompt: { kind: 'use', label, until: Infinity } });
      else if (!label && g.prompt?.kind === 'use') game.set({ prompt: null });
    }
    if (!input.take('KeyE') || !label) return;
    if (stairs) this.climb(stairs);
    else if (spot) {
      game.set({ prompt: null });
      spot.use();
    } else if (nearHer && g.carrying) this.give(g.carrying, target?.id ?? 'sophie');
    else if (nearFridge) game.set({ fridgeOpen: true, prompt: null });
    else if (nearHer) talkTo(target?.id ?? 'sophie');
  }

  /** E with the food near a girl (roamGirls.ts giveFood): she eats it, or says no. */
  private give(food: NonNullable<ReturnType<typeof game.get>['carrying']>, id: GirlId = 'sophie'): void {
    giveFood(food, id, (girl) => (girl === 'sophie' ? this.sophie.eat(EAT_SECONDS) : this.girls.here(girl)?.eat(EAT_SECONDS)));
  }

  /** A storey's rooms (loaded in the background; its textures go to the GPU as they come). */
  ensureLevel(level: Level): Promise<void> {
    const gl = this.w.renderer.gl;
    return this.w.house?.ensureLevel(level, (t) => gl.initTexture(t)) ?? Promise.resolve();
  }

  /** E at the stairs: the fade, him at the other end facing into that floor (the camera mode kept), the fade back. */
  private climb(end: NonNullable<ReturnType<StairsTransit['endAt']>>): void {
    game.set({ prompt: null });
    void this.stairs.go(end, async (to) => {
      // The upper floor may still be loading (the first minutes of play): the black holds until it is there.
      await this.ensureLevel(to.level);
      const mode = this.camera.mode;
      this.toLevel(to.level);
      const p = this.player;
      p.x = to.x;
      p.z = to.z;
      p.yaw = rad(to.yaw);
      p.clip = IDLE_CLIP;
      this.camera.resetLook(p.yaw);
      this.camera.mode = mode;
      this.him.play(clipOf(this.himSet, 'idle'), { fade: 0 });
      this.him.group.position.set(p.x, LEVEL_Y[to.level], p.z);
      this.him.group.rotation.set(0, p.yaw, 0);
      input.mouse();
    });
  }

  /** Puts him on a storey: the house shows it (and its walking grid and rooms are his). */
  toLevel(level: Level): void {
    this.level = level;
    this.w.house?.setLevel(level);
    this.him.floorY = LEVEL_Y[level];
  }

  /** Back to free roam after a scene (always on the ground floor): him at `at` (degrees), the standard look. */
  resume(at: { x: number; z: number; yaw: number }): void {
    this.farts.clear();
    this.toLevel(0);
    const p = this.player;
    p.x = at.x;
    p.z = at.z;
    p.yaw = rad(at.yaw);
    p.clip = IDLE_CLIP;
    this.camera.resetLook(p.yaw);
    this.him.play(clipOf(this.himSet, 'idle'), { fade: 0 });
    this.him.group.position.set(p.x, 0, p.z);
    this.him.group.rotation.set(0, p.yaw, 0);
    input.mouse();
  }
}
