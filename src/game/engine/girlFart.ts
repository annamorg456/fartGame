// A girl getting up to fart in the lean free roam (E2A; engine/girl.ts; GAME_FEEDBACK 3: never a fart seated): up from
// her seat with the baked rise, a step aside where the Sniff staging has her (the couch: past the coffee table's end),
// a turn to the staging's facing, the fart (`onStand`), standing while he may sniff (held while his prompt is up), then
// back: a step back, a turn to her seat and the sit-down (the girl plays it). A standing spot farts where she is and
// goes on with her activity. No React, no three.js.
import type { ActivitySpot } from '../data/activities.ts';
import { turnDelta } from '../world/player.ts';
import type { Pose } from './girlWalk.ts';

/** How long she stands with her back turned after a fart before she goes back (s; longer while his prompt is up). */
const STAND_AFTER_FART = 3;
const rad = (deg: number): number => (deg * Math.PI) / 180;

/** What the girl gives the sequence each frame. */
export interface FartStandHost {
  /** The rise clip has played out. */
  finished: () => boolean;
  /** A free clip (the game places her). */
  step: (name: 'walk' | 'turn' | 'idle') => void;
  placeFree: () => void;
  /** His Sniff prompt (or a talk) holds her up. */
  held: boolean;
  /** Her walking pace (m/s). */
  pace: number;
}

export type FartStandStep = 'going' | 'doing' | 'sit';

export class FartStand {
  private stage: 'up' | 'step' | 'turn' | 'stand' | 'stepBack' | 'back';
  private t = 0;
  private to: { x: number; z: number } | null = null;

  /** `yaw`: her facing for the fart (rad); `aside`: her step (m, + her right); `seated`: she rises first. */
  constructor(private readonly yaw: number, private readonly aside: number, seated: boolean, private onStand: (() => void) | null) {
    this.stage = seated ? 'up' : 'stand';
  }

  /** One frame: 'doing' (back to her activity, standing), 'sit' (sit down now), else 'going'. */
  tick(dt: number, me: Pose, s: ActivitySpot, h: FartStandHost): FartStandStep {
    this.t += dt;
    switch (this.stage) {
      case 'up':
        if (!h.finished()) return 'going';
        // Up at her stand spot: the free idle from here (the game turns her).
        me.x = s.stand.at[0];
        me.z = s.stand.at[2];
        me.yaw = rad(s.stand.yaw);
        h.placeFree();
        if (this.aside) {
          this.to = { x: me.x - Math.cos(this.yaw) * this.aside, z: me.z + Math.sin(this.yaw) * this.aside };
          this.stage = 'step';
          h.step('walk');
          return 'going';
        }
        this.stage = 'turn';
        h.step('turn');
        return 'going';
      case 'step':
      case 'stepBack': {
        const to = this.to!;
        const dx = to.x - me.x;
        const dz = to.z - me.z;
        const d = Math.hypot(dx, dz);
        const turn = turnDelta(me.yaw, Math.atan2(dx, dz));
        me.yaw += Math.sign(turn) * Math.min(Math.abs(turn), 6 * dt);
        const stepLen = Math.min(d, h.pace * dt);
        if (Math.abs(turn) < 1.2 && d > 1e-4) {
          me.x += (dx / d) * stepLen;
          me.z += (dz / d) * stepLen;
        }
        if (d - stepLen > 0.02) return 'going';
        me.x = to.x;
        me.z = to.z;
        this.stage = this.stage === 'step' ? 'turn' : 'back';
        if (this.stage === 'back') this.to = null;
        h.step('turn');
        return 'going';
      }
      case 'turn': {
        const d = turnDelta(me.yaw, this.yaw);
        me.yaw += Math.sign(d) * Math.min(Math.abs(d), 3.6 * dt);
        if (Math.abs(d) > 0.04) return 'going';
        me.yaw = this.yaw;
        this.stage = 'stand';
        this.t = 0;
        h.step('idle');
        const ready = this.onStand;
        this.onStand = null;
        ready?.();
        return 'going';
      }
      case 'stand':
        if (this.t < STAND_AFTER_FART || h.held) return 'going';
        if (!s.seat) return 'doing';
        if (this.to) {
          // Back to the stand point first (a step back from her step aside).
          this.to = { x: s.stand.at[0], z: s.stand.at[2] };
          this.stage = 'stepBack';
          h.step('walk');
          return 'going';
        }
        this.stage = 'back';
        h.step('turn');
        return 'going';
      case 'back': {
        const want = rad(s.stand.yaw);
        const d = turnDelta(me.yaw, want);
        me.yaw += Math.sign(d) * Math.min(Math.abs(d), 3.6 * dt);
        if (Math.abs(d) > 0.04) return 'going';
        me.yaw = want;
        return 'sit';
      }
    }
  }
}
