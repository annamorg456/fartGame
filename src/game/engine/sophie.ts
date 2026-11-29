// Sophie's day on the lean runtime (docs/GAME_PLAN.md §4.1; GAME_BATCHES E1 step 4): she picks her next activity by
// the hour (core/schedule.ts weights and her likes, never twice running), walks there along the nav grid's path with
// the walk clip at its pace (no gliding), and plays the activity's baked loop where the game puts it (the stove, the
// fridge, the couch seats: game-pack anims roam-sophie, placed by the clip's own world track). E1 stages cook, fridge,
// TV and phone (the activities with baked loops); E2 adds the rest. Eating is a standing loop where she is.
import { type AnimationClip, type Vector3 } from 'three';
import type { ActivityId } from '../core/contracts.ts';
import { MINUTES_PER_SECOND } from '../core/clock.ts';
import type { NavGrid, Point } from '../core/nav.ts';
import { rand, type Rand } from '../core/random.ts';
import { ACTIVITY_RULES, GIRL_LIKES, isWeekend } from '../core/schedule.ts';
import { turnDelta } from '../world/player.ts';
import type { LeanCharacter } from './character.ts';
import { type ClipSet, clipOf } from './clips.ts';

/** The activities with a baked loop (E1) and the clip of each. */
export const STAGED: ReadonlyArray<ActivityId> = ['cook', 'fridge', 'tv', 'phone'];
/** Her walk loop at 0.85 speed (indoors, calm). */
const WALK_RATE = 0.85;

export type SophieMode = 'walking' | 'turning' | 'doing' | 'eating';

interface Stand {
  at: [number, number, number];
  yaw: number;
}

const hourOf = (time: number): number => Math.floor((((time % 1440) + 1440) % 1440) / 60);

export class LeanSophie {
  mode: SophieMode = 'doing';
  activity: ActivityId = 'cook';
  x = -6.74;
  z = -4.3;
  yaw = Math.PI;
  /** Game minute when the activity ends. */
  until = 0;
  private path: Point[] = [];
  private eatLeft = 0;
  private readonly r: Rand;
  private wanted: ActivityId | null = null;
  /** Seconds she has waited for him to clear her way. */
  private blocked = 0;

  constructor(private readonly c: LeanCharacter, private readonly set: ClipSet, seed: number) {
    this.r = rand(seed ^ 0x3c6ef372);
  }

  private standOf(a: ActivityId): Stand {
    const meta = this.set.meta[a] as { stand?: Stand } | undefined;
    return meta?.stand ?? { at: [-6.74, 0, -4.3], yaw: 180 };
  }

  private clip(name: string): AnimationClip {
    return clipOf(this.set, name);
  }

  /** Her next activity by the hour (only the staged ones), never the one she just did. */
  private pick(time: number): ActivityId {
    const h = hourOf(time);
    const weekend = isWeekend(time);
    const rows = STAGED.map((id) => [id, id === this.activity ? 0 : ACTIVITY_RULES[id].weight(h, weekend) * (GIRL_LIKES.sophie[id] ?? 1)] as const);
    const total = rows.reduce((s, [, w]) => s + w, 0);
    let x = this.r() * (total || 1);
    for (const [id, w] of rows) {
      x -= w;
      if (x <= 0) return id;
    }
    return 'phone';
  }

  /** Puts her straight into an activity (the start of free roam, the dev hooks): its spot and loop at once. */
  place(a: ActivityId, time: number, minutes?: number): void {
    const act = STAGED.includes(a) ? a : 'cook';
    const s = this.standOf(act);
    this.activity = act;
    this.x = s.at[0];
    this.z = s.at[2];
    this.yaw = (s.yaw * Math.PI) / 180;
    this.mode = 'doing';
    this.path = [];
    const [lo, hi] = ACTIVITY_RULES[act].minutes;
    this.until = time + (minutes ?? Math.round(lo + this.r() * (hi - lo)));
    this.c.play(this.clip(act), { fade: 0 });
  }

  /** Sends her to an activity (she walks there). */
  goTo(a: ActivityId, nav: NavGrid | null, time: number): void {
    const act = STAGED.includes(a) ? a : this.pick(time);
    const s = this.standOf(act);
    this.wanted = act;
    const from = { x: this.x, z: this.z };
    const to = { x: s.at[0], z: s.at[2] };
    const found = nav?.findPath(nav.nearestWalkable(from.x, from.z) ?? from, nav.nearestWalkable(to.x, to.z) ?? to) ?? null;
    this.path = found && found.length ? [...found, to] : [to];
    this.mode = 'walking';
    this.c.play(this.clip('walk'), { fade: 0.3, speed: WALK_RATE });
  }

  /** She eats where she is (a standing loop) for `seconds`, then carries on. */
  eat(seconds: number): void {
    if (this.activity === 'tv' || this.activity === 'phone') {
      // Seated: she eats in her seat (no standing loop over the couch); the activity simply goes on.
      return;
    }
    this.mode = 'eating';
    this.eatLeft = seconds;
    this.c.play(this.clip('eat'), { fade: 0.3 });
  }

  /** One frame (free roam): the clock (game minutes), walking, arriving. */
  tick(dt: number, time: number, nav: NavGrid | null, him: { x: number; z: number }): void {
    switch (this.mode) {
      case 'doing':
        if (time >= this.until) this.goTo(this.pick(time), nav, time);
        break;
      case 'eating':
        this.eatLeft -= dt;
        if (this.eatLeft <= 0) {
          this.mode = 'doing';
          this.c.play(this.clip(this.activity), { fade: 0.3 });
        }
        break;
      case 'walking': {
        const next = this.path[0];
        if (!next) {
          this.mode = 'turning';
          break;
        }
        const speed = ((this.set.meta.walk?.speed as number | undefined) ?? 1.5) * WALK_RATE;
        const dx = next.x - this.x;
        const dz = next.z - this.z;
        const d = Math.hypot(dx, dz);
        // He is in the way: she waits, then steps round him (a waypoint to the side away from him), and after 3 s
        // walks on (a game never sticks on it).
        if (this.blocked < 3 && Math.hypot(him.x - (this.x + (dx / (d || 1)) * 0.3), him.z - (this.z + (dz / (d || 1)) * 0.3)) < 0.45) {
          this.blocked += dt;
          if (this.blocked > 1 && this.blocked - dt <= 1) {
            const side = (dx * (him.z - this.z) - dz * (him.x - this.x)) > 0 ? -1 : 1;
            const px = this.x + (-dz / (d || 1)) * 0.55 * side;
            const pz = this.z + (dx / (d || 1)) * 0.55 * side;
            if (!nav || nav.walkable(px, pz)) this.path.unshift({ x: px, z: pz });
          }
          break;
        }
        this.blocked = 0;
        const want = Math.atan2(dx, dz);
        const turn = turnDelta(this.yaw, want);
        // Sharp corners are turned on the spot (no sliding feet).
        if (Math.abs(turn) > 1.2) {
          this.yaw += Math.sign(turn) * Math.min(Math.abs(turn), 5 * dt);
          break;
        }
        this.yaw += Math.sign(turn) * Math.min(Math.abs(turn), 6 * dt);
        const step = Math.min(d, speed * dt);
        this.x += (dx / (d || 1)) * step;
        this.z += (dz / (d || 1)) * step;
        if (d - step < 0.02) this.path.shift();
        break;
      }
      case 'turning': {
        const act = this.wanted ?? 'cook';
        const want = (this.standOf(act).yaw * Math.PI) / 180;
        const turn = turnDelta(this.yaw, want);
        this.yaw += Math.sign(turn) * Math.min(Math.abs(turn), 4.2 * dt);
        if (Math.abs(turn) < 0.03) {
          const [lo, hi] = ACTIVITY_RULES[act].minutes;
          this.activity = act;
          this.until = time + Math.round(lo + this.r() * (hi - lo));
          this.mode = 'doing';
          this.c.play(this.clip(act), { fade: 0.35 });
        }
        break;
      }
    }
    // Walking and turning: the game places her; an activity's loop places her itself (its world track).
    if (this.mode === 'walking' || this.mode === 'turning' || this.mode === 'eating') {
      this.c.group.position.set(this.x, 0, this.z);
      this.c.group.rotation.set(0, this.yaw, 0);
    }
  }

  /** Her hips (clouds) and back direction (where the cloud drifts). */
  back(out: Vector3): Vector3 {
    return out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
  }

  /** Real seconds an activity of `minutes` game minutes lasts (one game minute a second in free roam). */
  static seconds(minutes: number): number {
    return minutes / MINUTES_PER_SECOND;
  }
}
