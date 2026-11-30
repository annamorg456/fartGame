// The other girls in the lean free roam (E2A): the household (engine/household.ts: the sister, the friends dropping by)
// loaded on demand into the world, where they are for him (walking round them, the camera keeping clear, hidden upstairs
// unless their room shows down the stairwell), their farts during an activity (never the sister: core/farts.ts rollFart,
// they get up from a seat first: LeanGirl.fartStanding), and who E reaches (talk, give the food). Free roam's own logic
// (engine/roam.ts) calls in here. No React.
import type { Vector3 } from 'three';
import { type FartGirlId, type GirlId, isFartGirl } from '../core/contracts.ts';
import { rollFart } from '../core/farts.ts';
import { rand, type Rand } from '../core/random.ts';
import type { HitZone } from '../core/stink.ts';
import { feed } from '../core/gas.ts';
import type { FoodId } from '../core/types.ts';
import { FOODS } from '../data/foods.ts';
import { GIRLS } from '../data/girls.ts';
import { emitWorld } from '../world/events.ts';
import { game } from '../world/store.ts';
import { lineFor } from '../world/talk.ts';
import { loadPack } from './assets.ts';
import { girlParts, roamSetOf } from './cast.ts';
import { LeanCharacter } from './character.ts';
import { clipSet } from './clips.ts';
import type { LeanGirl } from './girl.ts';
import { LeanHousehold } from './household.ts';
import type { LeanWorld } from './world.ts';

/** What free roam tells the girls each frame. */
export interface RoamSide {
  time: () => number;
  him: () => { x: number; z: number };
  /** Sophie's floor spot and the spot key she holds or walks to. */
  sophie: () => { x: number; z: number; spot: string | null; shown?: boolean };
}

/** A girl's fart as free roam stages it (the cloud from her hips, drifting off her back). */
export interface FartSource {
  id: FartGirlId;
  c: LeanCharacter;
  back: (out: Vector3) => Vector3;
  activity: string;
  spot: string | null;
  x: number;
  z: number;
  yaw: number;
  stood: boolean;
}

/**
 * The food he carries, given to a girl (Sophie or another): she eats it (`eat` starts her eating loop), or says no (a
 * food she refuses). The sister never farts: no gas for her, only a better mood.
 */
export function giveFood(food: FoodId, id: GirlId, eat: (id: GirlId) => void): void {
  const save = game.get().save;
  if (!save) return;
  const name = GIRLS[id].name;
  const result = feed(save, food, GIRLS[id].taste, id);
  if (!result.ok) {
    game.set({ save: result.save });
    if (result.reason === 'refused') {
      const text = lineFor('refused', id, `${FOODS[food].name}? No way. Not even for you.`, { food: FOODS[food].name.toLowerCase() });
      game.set({ dialog: { speaker: name, text, choices: [{ id: 'ok', label: 'Fair enough.' }], onPick: () => undefined } });
    } else game.set({ carrying: null });
    return;
  }
  game.set({ save: result.save, carrying: null, prompt: null });
  emitWorld({ kind: 'fed', girl: id });
  const f = FOODS[food];
  const hours = f.readyMinutes >= 60 ? `${f.readyMinutes / 60} h` : `${f.readyMinutes} min`;
  const said = lineFor(result.favourite ? 'fed_favourite' : 'fed', id, 'Thanks.', { food: f.name });
  if (id === 'chiara') game.toast(`${name}: "${said}" (She looks happier.)`, 4.5);
  else game.toast(`${name}: "${said}" (+${f.gas} gas in ${hours}${result.favourite ? ', her favourite' : ''})`, 4.5);
  eat(id);
}

export class RoamGirls {
  readonly household: LeanHousehold;
  private readonly lastFart = new Map<FartGirlId, number>();
  /** Everyone this free roam put in the scene, and whether it is over (`dispose`). */
  private readonly cast: LeanCharacter[] = [];
  private over = false;
  private readonly r: Rand;

  constructor(private readonly w: LeanWorld, side: RoamSide, seed: number) {
    this.r = rand(seed ^ 0x2545f491);
    this.household = new LeanHousehold({
      time: side.time,
      nav: () => w.house?.nav ?? null,
      him: side.him,
      sophie: side.sophie,
      load: (id) => this.load(id),
    }, seed);
  }

  /** Her character in free roam's dress and her roam clips, added to the scene with her textures on the GPU. */
  private async load(id: GirlId): Promise<{ c: LeanCharacter; set: Awaited<ReturnType<typeof clipSet>> }> {
    const pack = await loadPack();
    const dress = game.get().save?.dress ?? 'dressed';
    const [c, set] = await Promise.all([LeanCharacter.load(id, girlParts(pack, id, dress, 'roam')), clipSet(roamSetOf(id))]);
    c.setVisible(false);
    if (this.over) return { c, set };
    this.cast.push(c);
    this.w.scene.add(c.group, c.shadow);
    for (const t of c.textures()) this.w.renderer.gl.initTexture(t);
    // Behind the loading screen the warm-up's frame does it; in play, a part a frame.
    if (this.w.ready) await this.w.renderer.upload(c.meshes);
    return { c, set };
  }

  /**
   * Another free roam starts (E3C): everyone of this one leaves the scene. They used to stay where they were, seen in the
   * next one and in its sessions (the sister too).
   */
  dispose(): void {
    this.over = true;
    for (const c of this.cast) {
      c.setVisible(false);
      this.w.scene.remove(c.group, c.shadow);
    }
    this.cast.length = 0;
  }

  present(): LeanGirl[] {
    return this.household.present();
  }

  /** Their floor spots (he walks round them; downstairs only). */
  others(): Array<{ x: number; z: number }> {
    return this.present().map((g) => ({ x: g.x, z: g.z }));
  }

  /** The bodies the roam camera keeps clear of (or hides when it is inside one). */
  bodies(): Array<{ id: string; x: number; z: number; radius: number; height: number }> {
    return this.present().map((g) => ({ id: g.id, x: g.x, z: g.z, radius: 0.42, height: 1.8 }));
  }

  /** Who shows: downstairs, every girl the lens is not inside of; upstairs, a girl whose room shows down the stairwell. */
  visibility(downstairs: boolean, blocking: readonly string[], roomShown: (x: number, z: number) => boolean): void {
    for (const g of this.present()) g.c.setVisible(downstairs ? !blocking.includes(g.id) : roomShown(g.x, g.z));
  }

  /** One frame: their days. */
  tick(dt: number, held: (g: LeanGirl) => boolean): void {
    this.household.tick(dt, held);
  }

  /**
   * Game minutes passed: maybe one of them farts (an activity on, with gas; never the sister, never asleep); `fart`
   * stages it. True when one did.
   */
  roll(minutes: number, fart: (g: LeanGirl, zone: HitZone) => void): boolean {
    const save = game.get().save;
    if (!save) return false;
    for (const g of this.present()) {
      // Only where his Sniff can be staged (world/sniffSpots.ts): she keeps her gas elsewhere.
      if (!isFartGirl(g.id) || g.mode !== 'doing' || g.activity === 'sleep' || !g.sniffable) continue;
      const since = save.time - (this.lastFart.get(g.id) ?? -999);
      if (!rollFart(save.girls[g.id].gas, minutes, since, this.r)) continue;
      this.lastFart.set(g.id, save.time);
      fart(g, 'normal');
      return true;
    }
    return false;
  }

  /** A girl farted (any way: on her own, a talk, the director): her pause before the next starts now. */
  noteFart(id: FartGirlId, time: number): void {
    this.lastFart.set(id, time);
  }

  /** The fart source of a girl (for free roam's cloud, sound and Sniff prompt). */
  source(g: LeanGirl): FartSource | null {
    if (!isFartGirl(g.id)) return null;
    return {
      id: g.id, c: g.c, back: (out) => (g.seated ? out.set(0, 0.7, 0) : out.set(-Math.sin(g.yaw), 0, -Math.cos(g.yaw))),
      activity: g.activity, spot: g.spot?.key ?? null, x: g.x, z: g.z, yaw: g.yaw, stood: g.stoodUp,
    };
  }

  /** The girl E reaches: the nearest one doing something within `reach`, or null. */
  nearest(p: { x: number; z: number }, reach: number): LeanGirl | null {
    let best: LeanGirl | null = null;
    let bestD = reach;
    for (const g of this.present()) {
      if (g.mode !== 'doing' && !(g.mode === 'busy' && g.spot)) continue;
      const d = Math.hypot(p.x - g.x, p.z - g.z);
      if (d < bestD) {
        best = g;
        bestD = d;
      }
    }
    return best;
  }

  /** A girl by id when she is in the house. */
  here(id: GirlId): LeanGirl | null {
    const g = this.household.get(id);
    return g?.present ? g : null;
  }
}

