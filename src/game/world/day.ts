// Free roam's clock and Sophie (docs/GAME_PLAN.md §4.1, §6): the game clock runs (one game minute a second), food
// digests and gas comes back, his meter drains, the fridge restocks in the morning, Sophie lives her schedule and,
// while she has gas, farts now and then during an activity: the cloud and a deep sound at her hips, a smirk, and the
// Sniff prompt for about 4 seconds.
import { playback } from '../../app/playback.ts';
import { MINUTES_PER_SECOND } from '../core/clock.ts';
import { afterRoamFart, rollFart } from '../core/farts.ts';
import { advance, withGirl } from '../core/gas.ts';
import { kindFor } from '../core/bar.ts';
import { rand, type Rand } from '../core/random.ts';
import type { HitZone } from '../core/stink.ts';
import { SOPHIE_ID } from '../data/cast.ts';
import { ROAM_DURATION } from '../data/house.ts';
import { writeFart } from '../session/fartWriter.ts';
import { editDoc } from './docEdit.ts';
import type { Sophie, SophieCtx } from './sophie.ts';
import { game } from './store.ts';
import { addExpression, pruneBefore } from './timelineWrite.ts';

/** How long the Sniff prompt stays up (s). */
export const SNIFF_WINDOW = 4.2;

export interface LastFart {
  /** Real seconds (performance.now / 1000) when it happened. */
  at: number;
  /** Scene time of the event (free roam's timeline). */
  sceneT: number;
  activity: Sophie['activity'];
  x: number;
  z: number;
  yaw: number;
}

export class Day {
  private carry = 0;
  /** Free roam's looping timeline: cleared once before each wrap, pruned now and then. */
  private cleared = false;
  private pruned = 0;
  private lastFartTime = -999;
  /** Seconds left on the Sniff prompt, counted in frame time (capped per frame: a long frame never eats it). */
  private sniffLeft = 0;
  private readonly r: Rand;
  lastFart: LastFart | null = null;

  constructor(readonly sophie: Sophie, private readonly ctx: () => SophieCtx, seed: number) {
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
    this.sophie.update(dt, this.ctx());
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
      editDoc((d) => pruneBefore(d, Infinity));
    } else if (t < ROAM_DURATION - 30) this.cleared = false;
    if (Math.abs(t - this.pruned) > 30) {
      this.pruned = t;
      editDoc((d) => pruneBefore(d, t - 2));
    }
  }

  private maybeFart(minutes: number): void {
    const save = game.get().save;
    if (!save || this.sophie.state !== 'doing' || playback.get().time > ROAM_DURATION - 14) return;
    if (!rollFart(save.girls.sophie.gas, minutes, save.time - this.lastFartTime, this.r)) return;
    this.fart();
  }

  /** She farts now (free roam): the event a moment ahead of the playhead, a smirk, the Sniff prompt. */
  fart(zone: HitZone = 'normal'): void {
    const save = game.get().save;
    if (!save) return;
    this.lastFartTime = save.time;
    const t = playback.get().time + 0.35;
    const kind = kindFor(zone, save.girls.sophie.flavour, this.r);
    const run = this.r() < 0.25 ? 2 + (this.r() < 0.35 ? 1 : 0) : 1;
    editDoc((d) => {
      writeFart(d, SOPHIE_ID, kind, t, this.r, run);
      addExpression(d, SOPHIE_ID, 'expr_smirk', t + 0.4, 2.6, 0.75);
    });
    game.patchSave((s) => withGirl(s, 'sophie', afterRoamFart));
    const s = this.sophie;
    this.lastFart = { at: performance.now() / 1000, sceneT: t, activity: s.activity, x: s.x, z: s.z, yaw: s.yaw };
    this.sniffLeft = SNIFF_WINDOW;
    game.set({ prompt: { kind: 'sniff', label: 'Sniff', until: performance.now() / 1000 + SNIFF_WINDOW } });
  }
}
