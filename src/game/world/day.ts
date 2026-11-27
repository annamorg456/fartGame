// Free roam's clock and the girls (docs/GAME_PLAN.md §4.1, §6): the game clock runs (one game minute a second), food
// digests and gas comes back, his meter drains, the fridge restocks in the morning, the girls live their schedules and,
// while one has gas, she farts now and then during an activity: the cloud and a deep sound at her hips, a smirk, and
// the Sniff prompt for about 4 seconds. The sister never farts.
import { playback } from '../../app/playback.ts';
import { MINUTES_PER_SECOND } from '../core/clock.ts';
import { type FartGirlId, isFartGirl } from '../core/contracts.ts';
import { afterRoamFart, rollFart } from '../core/farts.ts';
import { advance, withGirl } from '../core/gas.ts';
import { kindFor } from '../core/bar.ts';
import { rand, type Rand } from '../core/random.ts';
import type { HitZone } from '../core/stink.ts';
import type { ActivityId } from '../core/contracts.ts';
import { ROAM_DURATION } from '../data/house.ts';
import { writeFart } from '../session/fartWriter.ts';
import { editDoc } from './docEdit.ts';
import type { Girl } from './girl.ts';
import type { Household } from './household.ts';
import { clearAttachKeys } from './seatKeys.ts';
import { game } from './store.ts';
import { addExpression, pruneBefore } from './timelineWrite.ts';

/** How long the Sniff prompt stays up (s). */
export const SNIFF_WINDOW = 4.2;

export interface LastFart {
  girl: FartGirlId;
  /** Real seconds (performance.now / 1000) when it happened. */
  at: number;
  /** Scene time of the event (free roam's timeline). */
  sceneT: number;
  activity: ActivityId;
  x: number;
  z: number;
  yaw: number;
}

export class Day {
  private carry = 0;
  /** Free roam's looping timeline: cleared once before each wrap, pruned now and then. */
  private cleared = false;
  private pruned = 0;
  private readonly lastFartTime = new Map<FartGirlId, number>();
  /** Seconds left on the Sniff prompt, counted in frame time (capped per frame: a long frame never eats it). */
  private sniffLeft = 0;
  private readonly r: Rand;
  lastFart: LastFart | null = null;

  constructor(readonly household: Household, seed: number) {
    this.r = rand(seed ^ 0x5bd1e995);
  }

  /** One frame of free roam's world (before the camera). */
  tick(dt: number): void {
    const save = game.get().save;
    if (!save) return;
    this.carry += dt * MINUTES_PER_SECOND;
    const minutes = Math.floor(this.carry);
    if (minutes >= 1) {
      this.carry -= minutes;
      game.patchSave((s) => advance(s, minutes));
      this.maybeFart(minutes);
    }
    this.loopCare();
    this.household.tick(dt);
    const prompt = game.get().prompt;
    if (prompt?.kind === 'sniff') {
      this.sniffLeft -= dt;
      if (this.sniffLeft <= 0) game.set({ prompt: null });
    }
    const toast = game.get().toast;
    if (toast && performance.now() / 1000 > toast.until) game.set({ toast: null });
  }

  /** Before the timeline wraps, nothing free roam wrote may be left to play again; old items go now and then. */
  private loopCare(): void {
    const t = playback.get().time;
    if (t > ROAM_DURATION - 4 && !this.cleared) {
      this.cleared = true;
      editDoc((d) => {
        pruneBefore(d, Infinity);
        // A sit-down's keys: the entity already holds the seat (world/seatKeys.ts).
        for (const g of this.household.girls.values()) if (g.mode !== 'standingUp') clearAttachKeys(d, g.entityId);
      });
    } else if (t < ROAM_DURATION - 30) this.cleared = false;
    if (Math.abs(t - this.pruned) > 30) {
      this.pruned = t;
      editDoc((d) => pruneBefore(d, t - 2));
    }
  }

  private maybeFart(minutes: number): void {
    const save = game.get().save;
    if (!save || playback.get().time > ROAM_DURATION - 14 || game.get().prompt?.kind === 'sniff') return;
    for (const g of this.household.present()) {
      if (!isFartGirl(g.id) || g.mode !== 'doing' || g.activity === 'sleep') continue;
      const since = save.time - (this.lastFartTime.get(g.id) ?? -999);
      if (rollFart(save.girls[g.id].gas, minutes, since, this.r)) {
        this.fart(g.id);
        return;
      }
    }
  }

  /** `girl` farts now (free roam): the event a moment ahead of the playhead, a smirk, the Sniff prompt. */
  fart(girl: FartGirlId = 'sophie', zone: HitZone = 'normal'): void {
    const save = game.get().save;
    const g: Girl | undefined = this.household.girls.get(girl);
    if (!save || !g?.present) return;
    this.lastFartTime.set(girl, save.time);
    const t = playback.get().time + 0.35;
    const kind = kindFor(zone, save.girls[girl].flavour, this.r);
    const run = this.r() < 0.25 ? 2 + (this.r() < 0.35 ? 1 : 0) : 1;
    editDoc((d) => {
      writeFart(d, g.entityId, kind, t, this.r, run);
      addExpression(d, g.entityId, 'expr_smirk', t + 0.4, 2.6, 0.75);
    });
    game.patchSave((s) => withGirl(s, girl, afterRoamFart));
    this.lastFart = { girl, at: performance.now() / 1000, sceneT: t, activity: g.activity, x: g.x, z: g.z, yaw: g.yaw };
    this.sniffLeft = SNIFF_WINDOW;
    game.set({ prompt: { kind: 'sniff', label: 'Sniff', until: performance.now() / 1000 + SNIFF_WINDOW } });
  }
}
