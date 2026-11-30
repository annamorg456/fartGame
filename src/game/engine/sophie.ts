// Sophie's day on the lean runtime (docs/GAME_PLAN.md §4.1; GAME_BATCHES E1 step 4): she picks her next activity by
// the hour (core/schedule.ts weights and her likes, never twice running), walks there along the nav grid's path with
// the walk clip at its pace (no gliding), and plays the activity's baked loop where the game puts it (the stove, the
// fridge, the couch seats: game-pack anims roam-sophie, placed by the clip's own world track). E1 stages cook, fridge,
// TV and phone (the activities with baked loops); E2 adds the rest. Eating is a standing loop where she is.
import { AnimationClip, Quaternion, QuaternionKeyframeTrack, Vector3, VectorKeyframeTrack } from 'three';
import type { ActivityId } from '../core/contracts.ts';
import { MINUTES_PER_SECOND } from '../core/clock.ts';
import type { NavGrid, Point } from '../core/nav.ts';
import { rand, type Rand } from '../core/random.ts';
import { ACTIVITY_RULES, GIRL_LIKES, isWeekend } from '../core/schedule.ts';
import { ACTIVITIES } from '../data/activities.ts';
import { turnDelta } from '../world/player.ts';
import type { LeanCharacter } from './character.ts';
import { type ClipSet, clipOf } from './clips.ts';

/** The activities with a baked loop (E1) and the clip of each. */
// Not the fridge (the user: "when sophia checks the fridge, the fridge doesnt open so she noclips inside, either make her
// NOT check the fridge, or make an actual fridge opening animation"): its door is part of the baked kitchen.
export const STAGED: ReadonlyArray<ActivityId> = ['cook', 'tv', 'phone'];
/** Her walk loop at 0.85 speed (indoors, calm). */
const WALK_RATE = 0.85;

export type SophieMode = 'walking' | 'turning' | 'doing' | 'eating' | 'standing';

/** Called, she walks at most this far (m) and stops this near him. */
const COME_FROM = 6.5;
const COME_NEAR = 1.05;

/** Seconds she stays standing after a fart before going back to her activity (the cloud and the Sniff prompt). */
const STAND_HOLD = 2.6;
/** The activities she does seated (the couch): she gets up before a fart (docs/GAME_FEEDBACK.md 3). */
const SEATED: ReadonlyArray<ActivityId> = ['tv', 'phone'];

interface Stand {
  at: [number, number, number];
  yaw: number;
}

const UP = new Vector3(0, 1, 0);

/** Her activities' spots (roam-sophie bakes each at its first spot: anims.ts bakeRoam). */
const spotKeyOf = (a: ActivityId): string => ACTIVITIES[a].spots[0]?.key ?? a;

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
  /** He called her (engine/bedroomCall.ts): she walks to where he is, then `ready`. */
  private coming: { him: () => { x: number; z: number }; ready: () => void } | null = null;
  /** Seconds she has waited for him to clear her way. */
  private blocked = 0;
  /** Seconds left of walking on past him (held up too long). */
  private passing = 0;
  /** Held in place (a talk with him is open, or his Sniff prompt is up): her activity does not end, she stays up. */
  held = false;
  /** The last clip made by heldClip (its cached action is dropped when the next one is made). */
  private lastHeld: AnimationClip | null = null;
  /** E2A: a spot another girl holds (Sophie picks another activity rather than share it). */
  spotTaken: ((spotKey: string) => boolean) | null = null;
  /** A baked way of farting where she is (engine/roamFart.ts): its clip's time, the fart's, and what it starts. */
  private gesturing: { t: number; at: number; end: number; ready: (() => void) | null } | null = null;
  /** Getting up to fart: rising, turning her back to him, holding; `ready` is the fart. */
  private stand: { phase: 'rise' | 'turn' | 'hold' | 'back' | 'sit'; t: number; face: number; ready: (() => void) | null; baked: boolean; stay?: boolean } | null = null;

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

  /**
   * `name` with her placement held where she is now (a `__group` track at x, z facing yaw). The activity loops place
   * her through `__group`; a blend between one of them and a clip without that track slides her through the world
   * origin (three's mixer blends towards the property's original value), so the rise and the sit-down blend against
   * this instead: she slides between her seat and her stand spot, which reads as getting up and sitting back down.
   */
  private heldClip(name: string): AnimationClip {
    // The previous held clip is done by now (seconds apart): drop its cached action.
    if (this.lastHeld && this.c.playing !== this.lastHeld) this.c.mixer.uncacheClip(this.lastHeld);
    const base = this.clip(name);
    const q = new Quaternion().setFromAxisAngle(UP, this.yaw);
    this.lastHeld = new AnimationClip(`${name}@held`, base.duration, [
      ...base.tracks,
      new VectorKeyframeTrack('__group.position', [0], [this.x, 0, this.z]),
      new QuaternionKeyframeTrack('__group.quaternion', [0], [q.x, q.y, q.z, q.w]),
    ]);
    return this.lastHeld;
  }

  /** Her next activity by the hour (only the staged ones), never the one she just did. */
  private pick(time: number): ActivityId {
    const h = hourOf(time);
    const weekend = isWeekend(time);
    const rows = STAGED.map((id) => [id, id === this.activity || this.spotTaken?.(spotKeyOf(id)) ? 0 : ACTIVITY_RULES[id].weight(h, weekend) * (GIRL_LIKES.sophie[id] ?? 1)] as const);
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
    let act = STAGED.includes(a) ? a : 'cook';
    // E2A: a spot another girl holds (a friend on that couch seat): another of hers.
    if (this.spotTaken?.(spotKeyOf(act))) act = STAGED.find((x) => !this.spotTaken?.(spotKeyOf(x))) ?? act;
    const s = this.standOf(act);
    this.activity = act;
    this.x = s.at[0];
    this.z = s.at[2];
    this.yaw = (s.yaw * Math.PI) / 180;
    this.mode = 'doing';
    this.gesturing = null;
    this.coming = null;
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
    this.gesturing = null;
    this.coming = null;
    const from = { x: this.x, z: this.z };
    const to = { x: s.at[0], z: s.at[2] };
    const found = nav?.findPath(nav.nearestWalkable(from.x, from.z) ?? from, nav.nearestWalkable(to.x, to.z) ?? to) ?? null;
    this.path = found && found.length ? [...found, to] : [to];
    this.mode = 'walking';
    this.c.play(this.clip('walk'), { fade: 0.3, speed: WALK_RATE });
  }

  /**
   * He calls her: she walks to where he is (from no further than COME_FROM m of the way: the rest she is out of sight),
   * stops beside him, turns to him, then `ready`. False when she is busy (farting, getting up).
   */
  comeTo(nav: NavGrid | null, him: () => { x: number; z: number }, ready: () => void): boolean {
    if (this.mode !== 'doing' && this.mode !== 'walking' && this.mode !== 'turning' && this.mode !== 'eating') return false;
    if (this.mode === 'doing') {
      const s = this.standOf(this.activity);
      this.x = s.at[0];
      this.z = s.at[2];
      this.yaw = (s.yaw * Math.PI) / 180;
    }
    const to = him();
    const start = nav?.nearestWalkable(this.x, this.z) ?? { x: this.x, z: this.z };
    const goal = nav?.nearestWalkable(to.x, to.z) ?? to;
    const found = nav?.findPath(start, goal) ?? null;
    let way: Point[] = found && found.length ? [start, ...found] : [start, goal];
    let left = way.slice(1).reduce((d, p, i) => d + Math.hypot(p.x - way[i]!.x, p.z - way[i]!.z), 0);
    // The far part of the way passes at once (two rooms off).
    while (left > COME_FROM && way.length > 1) {
      const step = Math.hypot(way[1]!.x - way[0]!.x, way[1]!.z - way[0]!.z);
      const skip = Math.min(step, left - COME_FROM);
      const k = step > 0 ? skip / step : 1;
      const from = { x: way[0]!.x + (way[1]!.x - way[0]!.x) * k, z: way[0]!.z + (way[1]!.z - way[0]!.z) * k };
      way = skip >= step - 1e-6 ? way.slice(1) : [from, ...way.slice(1)];
      left -= skip;
    }
    this.x = way[0]!.x;
    this.z = way[0]!.z;
    this.path = way.slice(1);
    this.gesturing = null;
    this.stand = null;
    this.wanted = null;
    this.blocked = 0;
    this.coming = { him, ready };
    this.mode = 'walking';
    if (this.path[0]) this.yaw = Math.atan2(this.path[0].x - this.x, this.path[0].z - this.z);
    this.c.play(this.clip('walk'), { fade: 0.15, speed: WALK_RATE });
    return true;
  }

  /** She is on her way to him, or there and waiting for his answer. */
  get called(): boolean {
    return !!this.coming || (this.mode === 'standing' && !!this.stand?.stay);
  }

  /** He wants nothing after all: on to her next activity. */
  leaveCall(nav: NavGrid | null, time: number): void {
    this.stand = null;
    this.goTo(this.pick(time), nav, time);
  }

  /** Beside him: she turns to him and asks. */
  private arriveAt(him: { x: number; z: number }): void {
    const ready = this.coming?.ready ?? null;
    this.coming = null;
    this.path = [];
    this.mode = 'standing';
    this.stand = { phase: 'turn', t: 0, face: Math.atan2(him.x - this.x, him.z - this.z), ready, baked: false, stay: true };
    this.c.play(this.clip('idle'), { fade: 0.25 });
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

  /** A waypoint beside him (the clearer side), then the rest of her way. */
  private stepRound(nav: NavGrid | null, him: { x: number; z: number }): void {
    const goal = this.path[this.path.length - 1];
    if (!goal) return;
    const len = Math.hypot(this.x - him.x, this.z - him.z) || 1;
    const ax = (this.x - him.x) / len;
    const az = (this.z - him.z) / len;
    for (const s of [1, -1]) {
      const p = { x: him.x - az * s * 0.85 + ax * 0.2, z: him.z + ax * s * 0.85 + az * 0.2 };
      if (nav && !nav.walkable(p.x, p.z)) continue;
      this.path = [p, ...(nav?.findPath(p, goal) ?? []), goal];
      return;
    }
  }

  /** One frame (free roam): the clock (game minutes), walking, arriving. */
  tick(dt: number, time: number, nav: NavGrid | null, him: { x: number; z: number }): void {
    switch (this.mode) {
      case 'doing':
        if (this.gesturing) this.gestureOn(dt);
        else if (time >= this.until && !this.held) this.goTo(this.pick(time), nav, time);
        break;
      case 'standing': {
        const st = this.stand;
        if (!st) {
          this.mode = 'doing';
          break;
        }
        if (st.phase === 'rise') {
          st.t -= dt;
          if (st.t <= 0 || (st.baked && this.c.finished)) {
            // Up: the plain idle from here (same pose, no placement track), so the game turns her.
            st.phase = 'turn';
            this.c.play(this.clip('idle'), { fade: st.baked ? 0.15 : 0 });
          }
        } else if (st.phase === 'back') {
          // E2A: turning back to her seat's stand facing, then the baked sit-down.
          const want = (this.standOf(this.activity).yaw * Math.PI) / 180;
          const turn = turnDelta(this.yaw, want);
          this.yaw += Math.sign(turn) * Math.min(Math.abs(turn), 4 * dt);
          if (Math.abs(turn) < 0.05) {
            this.yaw = want;
            st.phase = 'sit';
            const sit = this.clip(`sit:${this.activity}`);
            st.t = sit.duration;
            this.c.play(sit, { fade: 0.2, loop: false });
          }
        } else if (st.phase === 'sit') {
          st.t -= dt;
          if (st.t <= 0 || this.c.finished) {
            this.stand = null;
            this.c.play(this.clip(this.activity), { fade: 0.3 });
            const [lo, hi] = ACTIVITY_RULES[this.activity].minutes;
            this.until = time + Math.round(lo + this.r() * (hi - lo));
            this.mode = 'doing';
          }
        } else if (st.phase === 'turn') {
          const turn = turnDelta(this.yaw, st.face);
          this.yaw += Math.sign(turn) * Math.min(Math.abs(turn), 4 * dt);
          if (Math.abs(turn) < 0.05) {
            st.phase = 'hold';
            st.t = STAND_HOLD;
            const ready = st.ready;
            st.ready = null;
            ready?.();
          }
        } else {
          // He called her: she stays until he has answered (leaveCall, or the session).
          if (st.stay) break;
          st.t -= dt;
          // Held (his Sniff prompt is up, or a talk): she waits standing for him, then goes back.
          if (st.t <= 0 && !this.held && st.baked) {
            // E2A: the baked way back: she turns to her seat and sits down (GAME_FEEDBACK 3).
            st.phase = 'back';
          } else if (st.t <= 0 && !this.held) {
            // Back to her activity: a blend from her held spot into its loop (seated: she sits back down).
            this.stand = null;
            this.c.play(this.heldClip('idle'), { fade: 0 });
            this.c.play(this.clip(this.activity), { fade: 0.8 });
            const [lo, hi] = ACTIVITY_RULES[this.activity].minutes;
            this.until = time + Math.round(lo + this.r() * (hi - lo));
            this.mode = 'doing';
          }
        }
        break;
      }
      case 'eating':
        this.eatLeft -= dt;
        if (this.eatLeft <= 0) {
          this.mode = 'doing';
          this.c.play(this.clip(this.activity), { fade: 0.3 });
        }
        break;
      case 'walking': {
        if (this.coming) {
          const at = this.coming.him();
          if (Math.hypot(at.x - this.x, at.z - this.z) < COME_NEAR || !this.path.length) {
            this.arriveAt(at);
            break;
          }
        }
        const next = this.path[0];
        if (!next) {
          this.mode = 'turning';
          break;
        }
        const speed = ((this.set.meta.walk?.speed as number | undefined) ?? 1.5) * WALK_RATE;
        const dx = next.x - this.x;
        const dz = next.z - this.z;
        const d = Math.hypot(dx, dz);
        // He is in the way: she waits a second, steps round him (as the other girls: girlWalk.ts), and held up for 3 s
        // she walks on past him for a moment (her timer used to reset at each step: she crept 2 cm every 3 s and, as long
        // as he stood there, never arrived).
        this.passing = Math.max(0, this.passing - dt);
        if (this.passing === 0 && Math.hypot(him.x - (this.x + (dx / (d || 1)) * 0.3), him.z - (this.z + (dz / (d || 1)) * 0.3)) < 0.45) {
          this.blocked += dt;
          if (this.blocked >= 3) {
            this.blocked = 0;
            this.passing = 1.5;
          } else if (this.blocked > 1 && this.blocked - dt <= 1) this.stepRound(nav, him);
          break;
        }
        if (this.passing === 0) this.blocked = Math.max(0, this.blocked - dt * 0.5);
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
    if (this.mode === 'walking' || this.mode === 'turning' || this.mode === 'eating' || this.mode === 'standing') {
      this.c.group.position.set(this.x, 0, this.z);
      this.c.group.rotation.set(0, this.yaw, 0);
    }
  }

  /** The spot she holds or walks to (its key in data/activities.ts: the other girls keep off it). */
  get spotKey(): string | null {
    return spotKeyOf(this.mode === 'walking' || this.mode === 'turning' ? (this.wanted ?? this.activity) : this.activity);
  }

  /** At her activity, free to fart. */
  get free(): boolean {
    return this.mode === 'doing' && !this.gesturing;
  }

  /** Whether a way of farting is baked at her activity. */
  hasWay(way: string): boolean {
    return this.set.clips.has(`fart:${this.activity}:${way}`);
  }

  /** A baked way of farting where she is (seated she stays in her seat): `ready` at the fart. False when it is not baked. */
  gesture(way: string, ready: () => void): boolean {
    const name = `fart:${this.activity}:${way}`;
    const clip = this.set.clips.get(name);
    if (!clip || !this.free) return false;
    this.gesturing = { t: 0, at: (this.set.meta[name]?.fartAt as number | undefined) ?? 1.3, end: clip.duration - 0.35, ready };
    this.c.play(clip, { fade: 0.35, loop: false });
    return true;
  }

  private gestureOn(dt: number): void {
    const g = this.gesturing!;
    g.t += dt;
    if (g.ready && g.t >= g.at) {
      const ready = g.ready;
      g.ready = null;
      ready();
    }
    if (g.t >= g.end) {
      this.gesturing = null;
      this.c.play(this.clip(this.activity), { fade: 0.4 });
    }
  }

  /** Whether her activity is a seated one (the couch). */
  get seated(): boolean {
    return this.mode === 'doing' && SEATED.includes(this.activity);
  }

  /**
   * She gets up to fart (docs/GAME_FEEDBACK.md 3 and 8): from a seat she rises to her spot's stand point (a blend into
   * the standing idle, until E2's baked rise and sit clips), turns her back to `him`, then `ready()` (the fart); after
   * STAND_HOLD seconds she goes back to her activity (seated: she sits back down). False when she is walking or busy.
   */
  standToFart(him: { x: number; z: number }, ready: () => void): boolean {
    if (this.mode !== 'doing' && this.mode !== 'eating') return false;
    this.gesturing = null;
    const seated = this.seated;
    if (this.mode === 'doing') {
      const s = this.standOf(this.activity);
      this.x = s.at[0];
      this.z = s.at[2];
      this.yaw = (s.yaw * Math.PI) / 180;
    }
    // Her back to him: she faces the way from him to her.
    const face = Math.atan2(this.x - him.x, this.z - him.z);
    this.mode = 'standing';
    // E2A (GAME_FEEDBACK 3): from a couch seat, her baked stand-up (roam-sophie `rise:<activity>`); else the blend.
    const rise = seated ? this.set.clips.get(`rise:${this.activity}`) : undefined;
    const baked = !!rise && this.set.clips.has(`sit:${this.activity}`);
    this.stand = { phase: 'rise', t: baked ? rise!.duration : seated ? 0.8 : 0.3, face, ready, baked };
    if (baked) this.c.play(rise!, { fade: 0.25, loop: false });
    else this.c.play(this.heldClip('idle'), { fade: seated ? 0.8 : 0.3 });
    return true;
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
