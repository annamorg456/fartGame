// Free roam on the lean runtime (docs/GAME_PLAN.md §4.1; GAME_BATCHES E1 step 4): mouse look, V for POV (never with
// Bare: free roam is never Bare anyway), WASD for him (world/player.ts: the walk clips at their pace, the nav grid's
// slide, never through her), the roam camera (world/gameCamera.ts: over his shoulder, pulled in by the house's BVH,
// inside his room), Sophie's day (sophie.ts), the game clock (one game minute a second: digestion, regen, his meter's
// drain, the fridge's morning), her farts during an activity (core/farts.ts: the cloud, a deep sound, a smirk, the
// Sniff prompt for 4.2 s), and E: the fridge, giving her the food, talking. Same prompts and labels as the studio
// runtime's world/interact.ts (the smoke check waits for them).
import { Vector3 } from 'three';
import { MINUTES_PER_SECOND } from '../core/clock.ts';
import { povAllowed } from '../core/dress.ts';
import { afterRoamFart, rollFart } from '../core/farts.ts';
import { advance, feed, restock, withGirl } from '../core/gas.ts';
import { kindFor } from '../core/bar.ts';
import { rand, type Rand } from '../core/random.ts';
import type { HitZone } from '../core/stink.ts';
import { STORM_GAS } from '../core/talk.ts';
import type { SaveState } from '../core/types.ts';
import { FOODS } from '../data/foods.ts';
import { GIRLS } from '../data/girls.ts';
import { HIM_START } from '../data/house.ts';
import { setWaitHook } from '../world/freePlayUi.ts';
import { GameCamera } from '../world/gameCamera.ts';
import { input } from '../world/input.ts';
import { IDLE_CLIP, Player, SNEAK_CLIP } from '../world/player.ts';
import { playSettings } from '../world/playSettings.ts';
import { game } from '../world/store.ts';
import { lineFor, setTalkFartHook, talkTo } from '../world/talk.ts';
import { reachScore } from '../world/reach.ts';
import { playFart } from './audio.ts';
import type { LeanCharacter } from './character.ts';
import { type ClipSet, clipOf } from './clips.ts';
import { LeanSophie } from './sophie.ts';
import type { LeanWorld } from './world.ts';

// The user: "keep that line of stink coming from the back hips for a while, and i can still click stink on it" (GAME_FEEDBACK 4):
// the Sniff prompt stays this long; she waits standing (held) meanwhile.
export const SNIFF_WINDOW = 10;
/** Seconds between the cloud's puffs while a fart sounds. */
const PUFF_EVERY = 0.5;
/** The clock's speed while T is held (one game hour in five seconds). */
const FAST_FORWARD = 12;
/** The longest "Wait for gas" skip, in game minutes. */
const WAIT_MAX = 360;
const FRIDGE = { x: -7.42, z: -4.25 };
const NEAR_FRIDGE = 1.3;
const NEAR_HER = 1.7;
const EAT_SECONDS = 6;
const rad = (d: number): number => (d * Math.PI) / 180;

export interface LastFart {
  /** She had got up from her seat for it (the Sniff cut scene's standing couch staging). */
  stood?: boolean;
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
  /** More things E does where he stands (W4: the bed at bedtime), after Sophie's and the fridge's: a label and the use. */
  readonly spots: Array<(at: { x: number; z: number }, time: number) => { label: string; use: () => void } | null> = [];

  constructor(private readonly w: LeanWorld, readonly him: LeanCharacter, private readonly himSet: ClipSet, save: SaveState) {
    this.player = new Player(HIM_START.at[0], HIM_START.at[2], rad(HIM_START.yaw));
    this.camera = new GameCamera(rad(HIM_START.yaw));
    this.sophie = new LeanSophie(w.sophie!, w.sophieSet!, save.seed);
    this.r = rand(save.seed ^ 0x5bd1e995);
    this.sophie.place('cook', save.time);
    him.play(clipOf(himSet, 'idle'), { fade: 0 });
    // The end of a talk with gas (world/talk.ts): she gets up, turns her back to him and farts.
    setTalkFartHook((girl) => girl === 'sophie' && this.talkFart());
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
      save = advance(save, 10);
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
  private keepPuffing(seconds: number, kind: string): void {
    // Through the sound, then a thinner trail from her hips while his Sniff prompt lasts (GAME_FEEDBACK 4).
    const puffs = Math.floor(Math.max(0, Math.max(seconds, SNIFF_WINDOW - 1) - 0.4) / PUFF_EVERY);
    for (let i = 1; i <= puffs; i++) {
      const t = 0.35 + i * PUFF_EVERY;
      window.setTimeout(() => {
        const w = this.w.sophie;
        if (!w || !this.active || game.get().phase !== 'roam') return;
        if (t > seconds && game.get().prompt?.kind !== 'sniff') return;
        this.w.clouds.burst(w.hipsPosition(new Vector3()), this.sophie.back(new Vector3()), kind, t > seconds ? 0.3 : 0.55, 0);
      }, t * 1000);
    }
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
    const holding = !!g.dialog || g.fridgeOpen;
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
    const speedOf = (clip: string): number => (this.himSet.meta[this.clipFor(clip)]?.speed as number | undefined) ?? 1.4;
    const changed = p.update(dt, { forward, right, sneak, camYaw: this.camera.yaw }, house.nav, speedOf, this.camera.mode === 'pov', [{ x: this.sophie.x, z: this.sophie.z }]);
    if (changed) this.him.play(clipOf(this.himSet, this.clipFor(p.clip)), { fade: 0.2, speed: p.rate });
    this.him.group.position.set(p.x, 0, p.z);
    this.him.group.rotation.set(0, p.yaw, 0);
    this.him.setVisible(this.camera.mode !== 'pov');
    this.clock(dt);
    this.sophie.held = !!game.get().dialog || game.get().prompt?.kind === 'sniff';
    this.sophie.tick(dt, game.get().save?.time ?? 0, house.nav, { x: p.x, z: p.z });
    this.him.update(dt);
    this.w.sophie!.update(dt);
    this.camera.apply(this.w.camera, dt, {
      x: p.x, z: p.z, moving: p.moving, eye: this.him.eyePosition(this.eye),
      collide: (from, to) => house.clearDistance(from, to),
      bodies: [{ id: 'sophie', x: this.sophie.x, z: this.sophie.z, radius: 0.42, height: 1.8 }],
      rooms: house.rects,
    });
    // A girl the lens is inside of (right behind him) is hidden for those frames.
    this.w.sophie!.setVisible(!this.camera.blocking.includes('sophie'));
    this.w.focus.set(p.x, 1, p.z);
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
      game.patchSave((s) => restock(advance(s, minutes)));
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

  private maybeFart(minutes: number): void {
    const save = game.get().save;
    if (!save || this.calm || game.get().prompt?.kind === 'sniff' || this.sophie.mode !== 'doing') return;
    if (!rollFart(save.girls.sophie.gas, minutes, save.time - this.lastFartTime, this.r)) return;
    // Never seated (docs/GAME_FEEDBACK.md 3): on the couch she gets up first.
    if (this.sophie.seated) {
      this.lastFartTime = save.time;
      this.sophie.standToFart(this.player, () => this.fart('normal'));
    } else this.fart('normal');
  }

  /** The end of a talk (world/talk.ts): she gets up, turns her back to him and farts; the Sniff prompt follows. */
  private talkFart(): boolean {
    const save = game.get().save;
    if (!save) return false;
    const zone: HitZone = save.girls.sophie.gas >= 60 ? 'strong' : 'normal';
    if (!this.sophie.standToFart(this.player, () => this.fart(zone))) this.fart(zone);
    return true;
  }

  /** Sophie farts now: the cloud at her hips, a deep sound (sometimes a run), a smirk, the Sniff prompt. */
  fart(zone: HitZone = 'normal'): void {
    const save = game.get().save;
    if (!save) return;
    this.lastFartTime = save.time;
    const kind = kindFor(zone, save.girls.sophie.flavour, this.r);
    const run = this.r() < 0.25 ? 2 + (this.r() < 0.35 ? 1 : 0) : 1;
    const hips = this.w.sophie!.hipsPosition(new Vector3());
    this.w.clouds.burst(hips, this.sophie.back(new Vector3()), kind, kind === 'deadly' || kind === 'long' ? 1.3 : 1, 0.35);
    // The cloud keeps coming from her hips as long as the fart sounds (3 s and more), following her.
    void playFart(kind === 'long' || kind === 'deadly', run, 0.35).then((seconds) => this.keepPuffing(seconds, kind));
    this.w.sophie!.addFaces([{ expr: 'expr_smirk', start: 0.75, length: 2.6, weight: 0.75 }]);
    game.patchSave((s) => withGirl(s, 'sophie', afterRoamFart));
    this.lastFart = { at: performance.now() / 1000, activity: this.sophie.activity, x: this.sophie.x, z: this.sophie.z, yaw: this.sophie.yaw, stood: this.sophie.mode === 'standing' };
    this.sniffLeft = SNIFF_WINDOW;
    game.set({ prompt: { kind: 'sniff', label: 'Sniff', until: performance.now() / 1000 + SNIFF_WINDOW } });
  }

  /** E and F: the fridge, giving her the food, talking; the Sniff prompt. */
  private interact(): void {
    const g = game.get();
    if (g.dialog || g.fridgeOpen) return;
    const p = this.player;
    const sniffing = g.prompt?.kind === 'sniff';
    if (sniffing && input.take('KeyF')) {
      game.set({ prompt: null });
      this.onSniff?.();
      return;
    }
    const her = this.sophie;
    const nearHer = her.mode === 'doing' || her.mode === 'eating' ? Math.hypot(p.x - her.x, p.z - her.z) < NEAR_HER : false;
    const toFridge = Math.hypot(p.x - FRIDGE.x, p.z - FRIDGE.z);
    const nearFridge = toFridge < NEAR_FRIDGE && (!nearHer || reachScore(p, FRIDGE) < reachScore(p, her));
    let label: string | null = null;
    if (nearHer && g.carrying) label = `Give the ${FOODS[g.carrying].name.toLowerCase()} to Sophie`;
    else if (nearFridge) label = 'Open the fridge';
    else if (nearHer) label = 'Talk to Sophie';
    const spot = label ? null : this.spots.reduce<ReturnType<LeanRoam['spots'][number]>>((found, f) => found ?? f(p, g.save?.time ?? 0), null);
    if (spot) label = spot.label;
    if (!sniffing) {
      if (label && g.prompt?.label !== label) game.set({ prompt: { kind: 'use', label, until: Infinity } });
      else if (!label && g.prompt?.kind === 'use') game.set({ prompt: null });
    }
    if (!input.take('KeyE') || !label) return;
    if (spot) {
      game.set({ prompt: null });
      spot.use();
    } else if (nearHer && g.carrying) this.give(g.carrying);
    else if (nearFridge) game.set({ fridgeOpen: true, prompt: null });
    else if (nearHer) talkTo('sophie');
  }

  private give(food: NonNullable<ReturnType<typeof game.get>['carrying']>): void {
    const save = game.get().save;
    if (!save) return;
    const result = feed(save, food, GIRLS.sophie.taste, 'sophie');
    if (!result.ok) {
      game.set({ save: result.save });
      if (result.reason === 'refused') {
        const text = lineFor('refused', 'sophie', `${FOODS[food].name}? No way. Not even for you.`, { food: FOODS[food].name.toLowerCase() });
        game.set({ dialog: { speaker: 'Sophie', text, choices: [{ id: 'ok', label: 'Fair enough.' }], onPick: () => undefined } });
      } else game.set({ carrying: null });
      return;
    }
    game.set({ save: result.save, carrying: null, prompt: null });
    const f = FOODS[food];
    const hours = f.readyMinutes >= 60 ? `${f.readyMinutes / 60} h` : `${f.readyMinutes} min`;
    const said = lineFor(result.favourite ? 'fed_favourite' : 'fed', 'sophie', 'Thanks.', { food: f.name });
    game.toast(`Sophie: "${said}" (+${f.gas} gas in ${hours}${result.favourite ? ', her favourite' : ''})`, 4.5);
    this.sophie.eat(EAT_SECONDS);
  }

  /** Back to free roam after a scene: him at `at` (degrees), the standard look. */
  resume(at: { x: number; z: number; yaw: number }): void {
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
