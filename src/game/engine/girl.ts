// A girl in free roam on the lean runtime besides Sophie (E2A, ported from E2's paused work; docs/GAME_PLAN.md §4.1):
// the friends and the sister live their day on their own baked clips (game-pack anims roam-<girl>: tools/gamePack/
// animRoam.ts). She walks to an activity's free spot along the nav grid (her walk loop at its pace; a sharp turn is
// stepped in place), keeps clear of him and the others (waits, steps round, walks on after a while), sits or lies down
// and gets up with the baked transitions (`sit:` / `rise:`), plays the activity's loop for its time and moves on.
// Friends come in at the front door and leave through it. The user's feedback (GAME_FEEDBACK 3): she never farts
// seated: she gets up, turns to face the seat (her back to the room, as the Sniff cut scene's standing staging has
// her), farts standing, waits while his Sniff prompt is up, then sits down again. No React.
import type { AnimationClip } from 'three';
import type { ActivityId, GirlId } from '../core/contracts.ts';
import type { NavGrid, Point } from '../core/nav.ts';
import type { Planned } from '../core/schedule.ts';
import { ACTIVITIES, type ActivitySpot } from '../data/activities.ts';
import { FRONT_DOOR } from '../data/house.ts';
import { turnDelta } from '../world/player.ts';
import type { LeanCharacter } from './character.ts';
import type { ClipSet } from './clips.ts';

/** Her walk loop's speed (world/girl.ts GIRL_WALK_RATE; Sophie's is 0.85). */
const WALK_RATE = 0.8;
/** A leg that starts more than this far round (rad) is turned into on the spot first. */
const TURN_IN_PLACE = 1.1;
/** She keeps this far (m, centre to centre) from other bodies, waits this long (s), then steps round. */
const PERSONAL = 0.62;
const WAIT_BEFORE_DETOUR = 1.6;
const GIVE_UP = 4;
const PASS_THROUGH = 1.5;
/** How long she stands with her back turned after a fart before she goes back (s; longer while his prompt is up). */
const STAND_AFTER_FART = 3;

export type GirlMode = 'away' | 'walking' | 'turning' | 'sittingDown' | 'doing' | 'standingUp' | 'busy' | 'leaving' | 'farting';

const rad = (deg: number): number => (deg * Math.PI) / 180;

/** What a girl needs from the world each frame. */
export interface GirlWorld {
  /** Game time (minutes). */
  time: number;
  nav: NavGrid | null;
  /** Other bodies on the floor (him, Sophie, the other girls). */
  bodies: (except: GirlId) => ReadonlyArray<{ x: number; z: number }>;
  /** Takes a spot (false when someone else has it). */
  claim: (girl: GirlId, key: string) => boolean;
  release: (girl: GirlId) => void;
  /** Her next activity (her plan for the day). */
  next: (girl: GirlId, time: number, prev: ActivityId | null) => Planned;
}

/** The fart she gets up for: where she faces, the stage, and what to call once she stands there. */
interface Rising {
  yaw: number;
  /** Her step aside from the stand point before she turns (m, + her right), and where it ends. */
  aside: number;
  to: { x: number; z: number } | null;
  stage: 'up' | 'step' | 'turn' | 'stand' | 'stepBack' | 'back';
  t: number;
  onStand: (() => void) | null;
}

export class LeanGirl {
  x = FRONT_DOOR.inside.at[0];
  z = FRONT_DOOR.inside.at[2];
  yaw = rad(FRONT_DOOR.inside.yaw);
  mode: GirlMode = 'away';
  activity: ActivityId = 'away';
  spot: ActivitySpot | null = null;
  /** Game minute the activity ends. */
  until = 0;
  /** Held where she is (a talk with him, his Sniff prompt for her fart): her activity does not end, she stays up. */
  held = false;
  private path: Point[] = [];
  private waited = 0;
  private heldUp = 0;
  private passing = 0;
  private eating = 0;
  private forced: Planned | null = null;
  private afterUp: 'next' | 'leave' = 'next';
  private rising: Rising | null = null;
  private stepClip = '';
  /** She stood up to fart (the Sniff's standing staging at her seat). */
  stoodUp = false;
  /**
   * The Sniff's staging at a spot (world/sniffSpots.ts: her facing, her step aside at a seat), or null when the spot has
   * none (she never farts there on her own). Set by the household.
   */
  sniffPlan: ((activity: ActivityId, spot: ActivitySpot) => { herYaw: number; aside: number } | null) | null = null;
  /** Called when she starts an activity. */
  onArrive: ((a: ActivityId) => void) | null = null;
  /** Called when she has walked out of the front door. */
  onGone: (() => void) | null = null;

  constructor(readonly id: GirlId, readonly c: LeanCharacter, private readonly set: ClipSet) {}

  get present(): boolean {
    return this.mode !== 'away';
  }

  /** Seated or lying on a piece now. */
  get seated(): boolean {
    return (this.mode === 'doing' || this.mode === 'sittingDown' || (this.mode === 'busy' && this.eating > 0)) && !!this.spot?.seat;
  }

  /** The spot's key in her clip set (`<activity>@<spot>`). */
  private key(s: ActivitySpot = this.spot!): string {
    return `${this.activity}@${s.key}`;
  }

  private clip(name: string): AnimationClip | null {
    return this.set.clips.get(name) ?? null;
  }

  /** Plays a clip; from a free clip into a placed one, her spot first (the mixer's blend starts from where she is). */
  private play(clip: AnimationClip, o: { fade?: number; loop?: boolean; speed?: number } = {}): void {
    if (!this.c.placed) this.placeFree();
    this.c.play(clip, o);
  }

  /** The way she faces to fart at her spot: the Sniff staging's (at a seat, facing it, her back to the room by default). */
  fartYaw(): number {
    const s = this.spot;
    if (!s) return this.yaw;
    const plan = this.sniffPlan?.(this.activity, s);
    return rad(plan?.herYaw ?? (s.seat ? s.stand.yaw + 180 : s.stand.yaw));
  }

  /** Whether her spot now has a Sniff staging (she farts on her own only there). */
  get sniffable(): boolean {
    return this.mode === 'doing' && !!this.spot && !!this.sniffPlan?.(this.activity, this.spot);
  }

  /** Puts her into an activity at once (free roam starts, a scene ends): no walk, no transition. */
  settle(w: GirlWorld, activity: ActivityId, until: number): boolean {
    const spot = this.pickSpot(w, activity);
    if (!spot) return false;
    this.activity = activity;
    this.spot = spot;
    this.until = until;
    this.x = spot.stand.at[0];
    this.z = spot.stand.at[2];
    this.yaw = rad(spot.stand.yaw);
    this.rising = null;
    this.stoodUp = false;
    this.c.setVisible(true);
    this.placeFree();
    this.loop(0);
    return true;
  }

  /** She comes in through the front door and walks to her first activity. */
  arrive(w: GirlWorld): void {
    this.x = FRONT_DOOR.inside.at[0];
    this.z = FRONT_DOOR.inside.at[2];
    this.yaw = rad(FRONT_DOOR.inside.yaw);
    this.mode = 'busy';
    this.activity = 'away';
    this.c.setVisible(true);
    this.placeFree();
    this.startNext(w);
  }

  /** She walks out through the front door (then she is away). */
  leave(w: GirlWorld): void {
    if (this.mode === 'away' || this.mode === 'leaving') return;
    this.forced = null;
    this.rising = null;
    if (this.seated) {
      this.standUp(w, 'leave');
      return;
    }
    this.walkOut(w);
  }

  /** Out of the house at once (the night, a scene that sends her home): hidden, her spot free. */
  vanish(w: GirlWorld): void {
    this.hold();
    this.mode = 'away';
    this.activity = 'away';
    this.spot = null;
    this.c.setVisible(false);
    w.release(this.id);
  }

  /** Busy with something else (a cut scene, a session, a talk scene): the schedule waits until `resume`. */
  hold(): void {
    if (this.mode === 'away') return;
    this.mode = 'busy';
    this.eating = 0;
    this.rising = null;
  }

  /** Back to her activity in place (after eating or a scene), or on to the next one. */
  resume(w: GirlWorld, extraMinutes = 0): void {
    if (this.mode === 'away') return;
    this.until = Math.max(this.until, w.time + extraMinutes);
    this.rising = null;
    this.stoodUp = false;
    if (this.spot) {
      this.x = this.spot.stand.at[0];
      this.z = this.spot.stand.at[2];
      this.yaw = rad(this.spot.stand.yaw);
      this.c.setVisible(true);
      this.placeFree();
      this.loop(0.3);
    } else this.startNext(w);
  }

  /** Ends what she does now and walks to `activity` (dev hooks, story beats, the director). */
  goTo(activity: ActivityId, w: GirlWorld, minutes = 30): void {
    if (this.mode === 'away') return;
    this.forced = { id: activity, minutes };
    this.until = 0;
    if (this.mode === 'busy') this.mode = 'doing';
  }

  /** She eats where she is for `seconds` (seated: her seat's eating loop; standing: the standing one), then carries on. */
  eat(seconds: number): void {
    if (this.mode !== 'doing') return;
    const here = this.spot?.seat ? this.clip(`eat:${this.key()}`) : null;
    const clip = here ?? (this.spot?.seat ? null : this.clip('eat'));
    if (!clip) return;
    this.mode = 'busy';
    this.eating = seconds;
    if (!here) this.placeFree();
    this.play(clip, { fade: 0.35 });
  }

  /**
   * Her fart in free roam (GAME_FEEDBACK 3): standing, she farts where she is (`onStand` at once); seated or lying, she
   * gets up first (the baked rise), turns to face the seat, farts standing (`onStand`), stands while he may sniff, turns
   * back and sits down again. False when she is not at an activity (walking, busy).
   */
  fartStanding(onStand: () => void): boolean {
    if (this.mode !== 'doing' || !this.spot) return false;
    if (!this.spot.seat) {
      this.stoodUp = false;
      this.mode = 'farting';
      this.rising = { yaw: this.yaw, aside: 0, to: null, stage: 'stand', t: 0, onStand: null };
      onStand();
      return true;
    }
    const rise = this.clip(`rise:${this.key()}`);
    if (!rise) return false;
    this.mode = 'farting';
    this.stoodUp = true;
    this.rising = { yaw: this.fartYaw(), aside: this.sniffPlan?.(this.activity, this.spot)?.aside ?? 0, to: null, stage: 'up', t: 0, onStand };
    this.play(rise, { fade: 0.25, loop: false });
    return true;
  }

  /** One frame: her logic, the mixer, then her placement when the clip does not place her. */
  frame(dt: number, w: GirlWorld): void {
    this.update(dt, w);
    if (this.mode === 'away') return;
    this.c.update(dt);
    if (!this.c.placed) this.placeFree();
  }

  private update(dt: number, w: GirlWorld): void {
    switch (this.mode) {
      case 'walking':
      case 'leaving':
        this.walk(dt, w);
        break;
      case 'turning': this.turn(dt); break;
      case 'sittingDown':
        if (this.c.finished) this.arrived();
        break;
      case 'standingUp':
        if (this.c.finished) this.afterStandUp(w);
        break;
      case 'farting': this.farting(dt); break;
      case 'doing':
        if (w.time >= this.until && !this.held) this.endActivity(w);
        break;
      case 'busy':
        if (this.eating > 0) {
          this.eating -= dt;
          if (this.eating <= 0) this.resume(w);
        }
        break;
      case 'away':
        return;
    }
  }

  private placeFree(): void {
    this.c.group.position.set(this.x, 0, this.z);
    this.c.group.rotation.set(0, this.yaw, 0);
  }

  /** The activity's loop at her spot (placed by the clip itself). */
  private loop(fade: number): void {
    const clip = this.clip(`act:${this.key()}`) ?? this.clip('idle');
    if (clip) this.play(clip, { fade });
    this.mode = 'doing';
  }

  private farting(dt: number): void {
    const r = this.rising;
    const s = this.spot;
    if (!r || !s) {
      this.mode = 'doing';
      return;
    }
    r.t += dt;
    switch (r.stage) {
      case 'up':
        if (!this.c.finished) return;
        // Up at her stand spot: the free idle from here (the game turns her).
        this.x = s.stand.at[0];
        this.z = s.stand.at[2];
        this.yaw = rad(s.stand.yaw);
        this.placeFree();
        if (r.aside) {
          // A step to the side first (the couch: past the coffee table's end), as the cut scene has her.
          const yaw = r.yaw;
          r.to = { x: this.x - Math.cos(yaw) * r.aside, z: this.z + Math.sin(yaw) * r.aside };
          r.stage = 'step';
          this.step('walk', WALK_RATE);
          return;
        }
        r.stage = 'turn';
        this.step('turn', 1);
        return;
      case 'step':
      case 'stepBack': {
        const to = r.to!;
        const dx = to.x - this.x;
        const dz = to.z - this.z;
        const d = Math.hypot(dx, dz);
        const want = Math.atan2(dx, dz);
        const turn = turnDelta(this.yaw, want);
        this.yaw += Math.sign(turn) * Math.min(Math.abs(turn), 6 * dt);
        const stepLen = Math.min(d, ((this.set.meta.walk?.speed as number | undefined) ?? 1.5) * WALK_RATE * dt);
        if (Math.abs(turn) < 1.2 && d > 1e-4) {
          this.x += (dx / d) * stepLen;
          this.z += (dz / d) * stepLen;
        }
        if (d - stepLen > 0.02) return;
        this.x = to.x;
        this.z = to.z;
        r.stage = r.stage === 'step' ? 'turn' : 'back';
        if (r.stage === 'back') r.to = null;
        this.step('turn', 1);
        return;
      }
      case 'turn': {
        const d = turnDelta(this.yaw, r.yaw);
        this.yaw += Math.sign(d) * Math.min(Math.abs(d), 3.6 * dt);
        if (Math.abs(d) > 0.04) return;
        this.yaw = r.yaw;
        r.stage = 'stand';
        r.t = 0;
        this.step('idle', 1);
        const ready = r.onStand;
        r.onStand = null;
        ready?.();
        return;
      }
      case 'stand':
        if (r.t < STAND_AFTER_FART || this.held) return;
        if (!s.seat) {
          this.rising = null;
          this.mode = 'doing';
          return;
        }
        if (r.to) {
          // Back to the stand point first (a step back from her step aside).
          r.to = { x: s.stand.at[0], z: s.stand.at[2] };
          r.stage = 'stepBack';
          this.step('walk', WALK_RATE);
          return;
        }
        r.stage = 'back';
        this.step('turn', 1);
        return;
      case 'back': {
        const want = rad(s.stand.yaw);
        const d = turnDelta(this.yaw, want);
        this.yaw += Math.sign(d) * Math.min(Math.abs(d), 3.6 * dt);
        if (Math.abs(d) > 0.04) return;
        this.yaw = want;
        this.rising = null;
        this.stoodUp = false;
        this.sitDown();
      }
    }
  }

  private pickSpot(w: GirlWorld, activity: ActivityId): ActivitySpot | null {
    const spots = ACTIVITIES[activity].spots;
    w.release(this.id);
    for (const s of spots) if (this.set.clips.has(`act:${activity}@${s.key}`) && w.claim(this.id, s.key)) return s;
    return null;
  }

  private endActivity(w: GirlWorld): void {
    if (this.seated) this.standUp(w, 'next');
    else this.startNext(w);
  }

  private standUp(w: GirlWorld, then: 'next' | 'leave'): void {
    const rise = this.spot ? this.clip(`rise:${this.key()}`) : null;
    this.afterUp = then;
    if (this.spot) {
      this.x = this.spot.stand.at[0];
      this.z = this.spot.stand.at[2];
      this.yaw = rad(this.spot.stand.yaw);
    }
    if (!rise) {
      this.afterStandUp(w);
      return;
    }
    this.mode = 'standingUp';
    this.play(rise, { fade: 0.25, loop: false });
  }

  private afterStandUp(w: GirlWorld): void {
    this.placeFree();
    if (this.afterUp === 'leave') this.walkOut(w);
    else this.startNext(w);
  }

  private startNext(w: GirlWorld): void {
    let next = this.forced ?? w.next(this.id, w.time, this.activity === 'away' ? null : this.activity);
    this.forced = null;
    let spot = this.pickSpot(w, next.id);
    // Every spot of it taken: something else (a few tries), else she waits where she is a little.
    for (let tries = 0; !spot && tries < 4; tries++) {
      next = w.next(this.id, w.time, next.id);
      spot = this.pickSpot(w, next.id);
    }
    if (!spot) {
      this.until = w.time + 5;
      this.mode = 'doing';
      this.spot = null;
      this.step('idle', 1);
      return;
    }
    this.activity = next.id;
    this.spot = spot;
    this.until = w.time + next.minutes + 3;
    this.walkTo(w, spot.stand.at, 'walking');
  }

  private walkTo(w: GirlWorld, at: readonly number[], mode: 'walking' | 'leaving'): void {
    const goal = { x: at[0]!, z: at[2]! };
    const nav = w.nav;
    const from = nav?.nearestWalkable(this.x, this.z) ?? { x: this.x, z: this.z };
    const to = nav?.nearestWalkable(goal.x, goal.z) ?? goal;
    const path = nav?.findPath(from, to) ?? [goal];
    this.path = path.length ? [...path, goal] : [goal];
    this.mode = mode;
    this.waited = 0;
    this.stepClip = '';
  }

  private walkOut(w: GirlWorld): void {
    w.release(this.id);
    this.spot = null;
    this.activity = 'away';
    this.walkTo(w, FRONT_DOOR.inside.at, 'leaving');
  }

  /** A free clip (walk, turn, idle) once (the game places her). */
  private step(name: string, speed: number): void {
    const key = `${name}:${speed}`;
    if (this.stepClip === key && !this.c.placed) return;
    this.stepClip = key;
    const clip = this.clip(name);
    if (clip) this.play(clip, { fade: 0.25, speed });
  }

  private walk(dt: number, w: GirlWorld): void {
    const target = this.path[0];
    if (!target) {
      if (this.mode === 'leaving') {
        this.gone();
        return;
      }
      this.mode = 'turning';
      this.step('turn', 1);
      return;
    }
    const dx = target.x - this.x;
    const dz = target.z - this.z;
    const dist = Math.hypot(dx, dz);
    const want = Math.atan2(dx, dz);
    const d = turnDelta(this.yaw, want);
    // A sharp corner: turn on the spot, stepping (no sliding feet), then walk on.
    if (Math.abs(d) > TURN_IN_PLACE && dist > 0.05) {
      this.step('turn', 1);
      this.yaw += Math.sign(d) * Math.min(Math.abs(d), 4.2 * dt);
      return;
    }
    const pace = ((this.set.meta.walk?.speed as number | undefined) ?? 1.5) * WALK_RATE;
    const stepLen = Math.min(dist, pace * dt);
    const nx = dist > 1e-4 ? this.x + (dx / dist) * stepLen : this.x;
    const nz = dist > 1e-4 ? this.z + (dz / dist) * stepLen : this.z;
    // Someone in the way: wait, then step round them; held up too long, she walks on for a moment.
    this.passing = Math.max(0, this.passing - dt);
    const blocker = this.passing > 0 ? undefined : w.bodies(this.id).find((b) => {
      const next = Math.hypot(b.x - nx, b.z - nz);
      return next < PERSONAL && next < Math.hypot(b.x - this.x, b.z - this.z) - 0.002;
    });
    if (blocker) {
      this.step('idle', 1);
      this.waited += dt;
      this.heldUp += dt;
      if (this.heldUp >= GIVE_UP) {
        this.passing = PASS_THROUGH;
        this.heldUp = 0;
      } else if (this.waited >= WAIT_BEFORE_DETOUR) this.detour(w, blocker);
      return;
    }
    this.waited = 0;
    if (this.passing === 0) this.heldUp = Math.max(0, this.heldUp - dt * 0.5);
    this.step('walk', WALK_RATE);
    this.yaw += Math.sign(d) * Math.min(Math.abs(d), 6 * dt);
    this.x = nx;
    this.z = nz;
    if (dist - stepLen < 0.04) this.path.shift();
  }

  /** A waypoint beside the blocker (the clearer side), then the rest of the way. */
  private detour(w: GirlWorld, b: { x: number; z: number }): void {
    this.waited = 0;
    const away = { x: this.x - b.x, z: this.z - b.z };
    const len = Math.hypot(away.x, away.z) || 1;
    const side = { x: -away.z / len, z: away.x / len };
    for (const s of [1, -1]) {
      const p = { x: b.x + side.x * s * 0.85 + (away.x / len) * 0.2, z: b.z + side.z * s * 0.85 + (away.z / len) * 0.2 };
      if (w.nav && !w.nav.walkable(p.x, p.z)) continue;
      const goal = this.path[this.path.length - 1];
      if (!goal) return;
      const rest = w.nav?.findPath(p, goal) ?? [goal];
      this.path = [p, ...rest, goal];
      return;
    }
  }

  private turn(dt: number): void {
    const spot = this.spot;
    if (!spot) {
      this.mode = 'doing';
      return;
    }
    const want = rad(spot.stand.yaw);
    const d = turnDelta(this.yaw, want);
    this.yaw += Math.sign(d) * Math.min(Math.abs(d), 4.2 * dt);
    if (Math.abs(d) > 0.03) return;
    this.yaw = want;
    if (spot.seat) this.sitDown();
    else {
      this.loop(0.35);
      this.arrived();
    }
  }

  /** Onto her seat from the stand spot (the baked transition), then the activity. */
  private sitDown(): void {
    const sit = this.spot ? this.clip(`sit:${this.key()}`) : null;
    if (!sit) {
      this.loop(0.35);
      this.arrived();
      return;
    }
    this.mode = 'sittingDown';
    this.play(sit, { fade: 0.25, loop: false });
  }

  private arrived(): void {
    if (this.mode === 'sittingDown') this.loop(0.3);
    this.mode = 'doing';
    this.onArrive?.(this.activity);
  }

  private gone(): void {
    this.mode = 'away';
    this.activity = 'away';
    this.c.setVisible(false);
    this.onGone?.();
  }
}
