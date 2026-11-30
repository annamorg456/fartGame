// Her random farts in free roam on the lean runtime (core/roamFartPlan.ts plans them): she says something first, waits,
// then farts one of the ways she has where she is. Seated she may stay in her seat (a lifted leg, a sneaky one); she gets
// up only if he comes to sniff, with the stink still on her hips (`rise`). One plan at a time; it is dropped when she
// walks off, he leaves the floor, or something else starts.
import { Vector3 } from 'three';
import type { FartGirlId } from '../core/contracts.ts';
import type { Rand } from '../core/random.ts';
import { type FartPlan, type FartWay, planFart } from '../core/roamFartPlan.ts';
import { GIRLS } from '../data/girls.ts';
import { game } from '../world/store.ts';
import { lineFor } from '../world/talk.ts';
import type { FartSource } from './roamGirls.ts';

/** A girl who can fart where she is now (Sophie, a friend). */
export interface FartPerformer {
  id: FartGirlId;
  /** At her activity (not walking, busy or already farting). */
  ready: () => boolean;
  seated: () => boolean;
  has: (way: FartWay) => boolean;
  /** The baked gesture; `onFart` at its fart. */
  gesture: (way: FartWay, onFart: () => void) => boolean;
  /** Up from her seat, her back to him, then `onFart`. */
  stand: (onFart: () => void) => boolean;
  source: () => FartSource | null;
}

export interface RoamFartHost {
  r: Rand;
  /** The fart itself: the cloud, the sound, the smirk, the Sniff prompt. */
  release: (src: FartSource, quiet: boolean) => void;
  /** Whether her plan may go on (free roam, his floor, no dialog). */
  free: () => boolean;
  puff: (src: FartSource) => void;
}

/** Seconds between the puffs that stay on her hips while she gets up for his nose. */
const RISE_PUFF = 0.35;
/** She is up well before this (s); else the rise is given up. */
const RISE_MAX = 8;

const say = (id: FartGirlId, key: string, fallback: string, seconds: number): void => game.toast(`${GIRLS[id].name}: "${lineFor(key, id, fallback)}"`, seconds);

export class RoamFarts {
  private plan: (FartPlan & { who: FartPerformer; t: number; saidSecond: boolean }) | null = null;
  private readonly last = new Map<FartGirlId, FartWay>();
  /** She is getting up for his nose: puffs from her hips until the cut scene. */
  private rising: { who: FartPerformer; t: number; left: number } | null = null;
  private after: { id: FartGirlId; key: string; t: number } | null = null;

  constructor(private readonly host: RoamFartHost) {}

  /** A plan is on (she has said something and is about to), or she is getting up for him. */
  get busy(): boolean {
    return !!this.plan || !!this.rising;
  }

  /** Whether her activity must not end now (her plan is on). */
  holds(id: FartGirlId): boolean {
    return this.plan?.who.id === id || this.rising?.who.id === id;
  }

  /** She will fart: says something (or not) and does, in a moment. False when she cannot here. */
  start(who: FartPerformer, way?: FartWay): boolean {
    if (this.busy || !who.ready()) return false;
    const plan = planFart(who.seated(), who.has, this.last.get(who.id) ?? null, this.host.r);
    if (way) Object.assign(plan, { way });
    if (plan.warning === 'sorry') say(who.id, 'fart_sorry', 'Sorry, I need to let one go.', 3);
    else if (plan.warning === 'tummy') say(who.id, 'fart_tummy', 'My tummy hurts...', 3.4);
    this.plan = { ...plan, who, t: 0, saidSecond: false };
    if (plan.warning !== 'none') who.source()?.c.addFaces([{ expr: plan.warning === 'tummy' ? 'expr_disgusted' : 'expr_smirk', start: 0, length: Math.min(3, plan.wait), weight: plan.warning === 'tummy' ? 0.35 : 0.6 }]);
    return true;
  }

  /** One frame of free roam. */
  tick(dt: number): void {
    if (this.after) {
      this.after.t -= dt;
      if (this.after.t <= 0) {
        const a = this.after;
        this.after = null;
        if (this.host.free()) say(a.id, a.key, 'Mm. Better.', 3);
      }
    }
    if (this.rising) {
      this.rising.left -= dt;
      this.rising.t -= dt;
      if (this.rising.left <= 0) this.rising = null;
    }
    if (this.rising) {
      if (this.rising.t <= 0) {
        this.rising.t = RISE_PUFF;
        const src = this.rising.who.source();
        if (src) this.host.puff(src);
      }
    }
    const p = this.plan;
    if (!p) return;
    if (!this.host.free() || !p.who.ready()) {
      this.plan = null;
      return;
    }
    p.t += dt;
    if (p.second !== null && !p.saidSecond && p.t >= p.wait - p.second) {
      p.saidSecond = true;
      say(p.who.id, 'fart_sorry', 'Sorry, I need to let one go.', 2.6);
    }
    if (p.t >= p.wait) {
      this.plan = null;
      this.perform(p.who, p.way);
    }
  }

  private perform(who: FartPerformer, way: FartWay): void {
    this.last.set(who.id, way);
    const release = (): void => {
      const src = who.source();
      if (!src) return;
      this.host.release(src, way === 'sneaky');
      const key = way === 'sneaky' ? 'fart_innocent' : way === 'lift' || way === 'hips' || way === 'strain' ? 'fart_proud' : null;
      if (key && this.host.r() < 0.65) this.after = { id: who.id, key, t: way === 'sneaky' ? 2.2 : 3 };
    };
    if (way === 'stand') {
      if (!who.stand(release)) release();
    } else if (way === 'still' || !who.gesture(way, release)) release();
  }

  /** He comes to sniff a fart she let go in her seat: she gets up with it still on her hips, then `ready`. False: no need. */
  rise(who: FartPerformer, ready: () => void): boolean {
    if (this.rising) return true;
    if (!who.seated()) return false;
    const up = who.stand(() => {
      this.rising = null;
      ready();
    });
    if (!up) return false;
    say(who.id, 'sniff_rise', 'It\'s still on me. Come here.', 3);
    this.rising = { who, t: 0, left: RISE_MAX };
    return true;
  }

  /** Free roam is left (a cut scene, a session). */
  clear(): void {
    this.plan = null;
    this.rising = null;
    this.after = null;
  }
}

/** A puff that hangs on her hips. */
export function hipPuff(src: FartSource, trail: (at: Vector3, dir: Vector3) => void): void {
  trail(src.c.hipsPosition(new Vector3()), src.back(new Vector3()));
}
