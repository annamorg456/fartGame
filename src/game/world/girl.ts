// A girl in free roam (docs/GAME_PLAN.md §4.1; S1's world/sophie.ts for any girl): she lives her day. She walks to an
// activity's free spot on an A* path (the walk clip at its own pace; a sharp turn is taken in place, stepping, so the
// feet never slide), keeps clear of him and the other girls (she waits, then steps round), sits or lies down through
// the engine's transitions (world/seatKeys.ts: no pop), does it for its time, gets up and moves on. Friends arrive at
// the front door and leave through it. Moved on her root every frame; clips go to the document.
import type { AssetRegistry } from '../../assets/registry.ts';
import type { CharacterEntity, Vec3 } from '../../document/types.ts';
import type { AnchorDef } from '../../interaction/anchors.ts';
import { snapAttachment } from '../../interaction/snap.ts';
import { rootOf } from '../../viewport/objects.ts';
import type { ActivityId, GirlId } from '../core/contracts.ts';
import type { NavGrid, Point } from '../core/nav.ts';
import { ACTIVITIES, type ActivitySpot } from '../data/activities.ts';
import { FRONT_DOOR } from '../data/house.ts';
import { characterIn, currentDoc, editDoc } from './docEdit.ts';
import { turnDelta } from './player.ts';
import { finishStandUp, GET_UP_SECONDS, LIE_DOWN_SECONDS, SIT_DOWN_SECONDS, sitDownKeys, STAND_UP_SECONDS, standUpKeys } from './seatKeys.ts';

export const GIRL_WALK = 'clip.walk_happy';
export const GIRL_WALK_RATE = 0.78;
const TURN_CLIP = 'clip.walk_in_place';
/** A leg that starts more than this far round (rad) is turned into on the spot first. */
const TURN_IN_PLACE = 1.1;
/** She keeps this far (m, centre to centre) from other bodies, waits this long (s), then steps round. */
const PERSONAL = 0.62;
const WAIT_BEFORE_DETOUR = 1.6;
/** After this long held up (s) she walks on regardless for a moment (a doorway he stands in, a squeeze). */
const GIVE_UP = 4;
const PASS_THROUGH = 1.5;

export type GirlMode = 'away' | 'walking' | 'turning' | 'sittingDown' | 'doing' | 'standingUp' | 'busy' | 'leaving';

const rad = (deg: number): number => (deg * Math.PI) / 180;
const deg = (r: number): number => (r * 180) / Math.PI;
const r4 = (v: number): number => Math.round(v * 10000) / 10000;

export interface Planned {
  id: ActivityId;
  minutes: number;
}

/** What a girl needs from the world each frame. */
export interface GirlWorld {
  /** Game time (minutes). */
  time: number;
  /** Free roam's playhead (scene seconds). */
  sceneT: number;
  nav: NavGrid | null;
  registry: AssetRegistry;
  /** Other bodies on the floor (him, the other girls). */
  bodies: (except: GirlId) => ReadonlyArray<{ x: number; z: number }>;
  /** Takes a spot (false when another girl has it). */
  claim: (girl: GirlId, key: string) => boolean;
  release: (girl: GirlId) => void;
  /** Her next activity (the schedule). */
  next: (girl: GirlId, time: number, prev: ActivityId | null) => Planned;
}

export class Girl {
  x = FRONT_DOOR.inside.at[0];
  z = FRONT_DOOR.inside.at[2];
  yaw = rad(FRONT_DOOR.inside.yaw);
  mode: GirlMode = 'away';
  activity: ActivityId = 'away';
  spot: ActivitySpot | null = null;
  /** Game minute the activity ends. */
  until = 0;
  private path: Point[] = [];
  private timer = 0;
  private waited = 0;
  private heldUp = 0;
  private passing = 0;
  private eating = 0;
  private forced: Planned | null = null;
  /** Called when she starts an activity (the world may fart her, the director may watch). */
  onArrive: ((a: ActivityId) => void) | null = null;
  /** Called when she has walked out of the front door. */
  onGone: (() => void) | null = null;

  constructor(readonly id: GirlId, readonly entityId: string) {}

  get present(): boolean {
    return this.mode !== 'away';
  }

  /** Seated or lying on a piece now. */
  get seated(): boolean {
    return (this.mode === 'doing' || this.mode === 'sittingDown') && !!this.spot?.seat;
  }

  get label(): string {
    return ACTIVITIES[this.activity].label;
  }

  /** Puts her into an activity at once (free roam starts, a session ends): no walk, no transition. */
  settle(w: GirlWorld, activity: ActivityId, until: number): boolean {
    const spot = this.pickSpot(w, activity);
    if (!spot) return false;
    this.activity = activity;
    this.spot = spot;
    this.until = until;
    this.x = spot.stand.at[0];
    this.z = spot.stand.at[2];
    this.yaw = rad(spot.stand.yaw);
    this.apply(w, false);
    return true;
  }

  /** She comes in through the front door and walks to her first activity. */
  arrive(w: GirlWorld): void {
    this.x = FRONT_DOOR.inside.at[0];
    this.z = FRONT_DOOR.inside.at[2];
    this.yaw = rad(FRONT_DOOR.inside.yaw);
    this.mode = 'busy';
    setVisible(this.entityId, true);
    this.startNext(w);
  }

  /** She walks out through the front door (then she is away). */
  leave(w: GirlWorld): void {
    if (this.mode === 'away' || this.mode === 'leaving') return;
    this.forced = null;
    if (this.seated) {
      this.standUp(w, 'leave');
      return;
    }
    this.walkOut(w);
  }

  /** Busy with something else (a cut scene, a session): the schedule waits until `resume`. */
  hold(): void {
    if (this.mode === 'away') return;
    this.mode = 'busy';
    this.eating = 0;
  }

  /** Back to her activity in place (after eating or a scene), or on to the next one. */
  resume(w: GirlWorld, extraMinutes = 0): void {
    if (this.mode === 'away') return;
    this.until = Math.max(this.until, w.time + extraMinutes);
    if (this.spot) this.apply(w, false);
    else this.startNext(w);
  }

  /** Ends what she does now and walks to `activity` (dev hooks, story beats, the director). */
  goTo(activity: ActivityId, w: GirlWorld, minutes = 30): void {
    if (this.mode === 'away') return;
    this.forced = { id: activity, minutes };
    this.until = 0;
    if (this.mode === 'busy') this.mode = 'doing';
    this.update(0, w);
  }

  /** She eats where she is (an upper-body clip over her pose) for `seconds`, then carries on. */
  eat(w: GirlWorld, clipId: string, seconds: number): void {
    const upper = w.registry.get(clipId) ? clipId : 'clip.thinking';
    this.mode = 'busy';
    this.eating = seconds;
    editDoc((d) => {
      const c = d.entities[this.entityId];
      if (c?.kind !== 'character') return;
      c.pose.handProp = 'none';
      c.pose.layers = { ...c.pose.layers, upper: { clipId: upper, weight: 1, speed: 1, offset: 0, loop: true } };
      c.pose.lookAt = { mode: 'none', point: null, targetId: null };
    });
  }

  /** One frame. */
  update(dt: number, w: GirlWorld): void {
    switch (this.mode) {
      case 'walking':
      case 'leaving':
        this.walk(dt, w);
        break;
      case 'turning': this.turn(dt, w); break;
      case 'sittingDown':
        this.timer -= dt;
        if (this.timer <= 0) this.arrived();
        break;
      case 'standingUp':
        this.timer -= dt;
        if (this.timer <= 0) this.afterStandUp(w);
        break;
      case 'doing':
        if (w.time >= this.until) this.endActivity(w);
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
    if (this.mode === 'walking' || this.mode === 'leaving' || this.mode === 'turning') {
      const root = rootOf(this.entityId);
      if (root && !characterIn(currentDoc(), this.entityId)?.attachment) {
        root.position.set(this.x, 0, this.z);
        root.rotation.set(0, this.yaw, 0);
      }
    }
  }

  private pickSpot(w: GirlWorld, activity: ActivityId): ActivitySpot | null {
    const spots = ACTIVITIES[activity].spots;
    w.release(this.id);
    for (const s of spots) if (w.claim(this.id, s.key)) return s;
    return null;
  }

  private endActivity(w: GirlWorld): void {
    if (this.seated) this.standUp(w, 'next');
    else this.startNext(w);
  }

  private afterLeave: 'next' | 'leave' = 'next';

  private standUp(w: GirlWorld, then: 'next' | 'leave'): void {
    const spot = this.spot;
    if (!spot) return;
    const lying = spot.seat?.anchor.startsWith('lie_') ?? false;
    const seconds = lying ? GET_UP_SECONDS : STAND_UP_SECONDS;
    editDoc((d) => standUpKeys(d, this.entityId, w.sceneT, spot.stand, seconds));
    this.x = spot.stand.at[0];
    this.z = spot.stand.at[2];
    this.yaw = rad(spot.stand.yaw);
    this.mode = 'standingUp';
    this.timer = seconds + 0.08;
    this.afterLeave = then;
  }

  private afterStandUp(w: GirlWorld): void {
    const spot = this.spot;
    if (spot) editDoc((d) => finishStandUp(d, this.entityId, spot.stand));
    if (this.afterLeave === 'leave') this.walkOut(w);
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
      writeFree(this.entityId, 'clip.idle_breathing', [this.x, 0, this.z], deg(this.yaw), {});
      return;
    }
    this.activity = next.id;
    this.spot = spot;
    this.until = w.time + next.minutes + 3;
    this.walkTo(w, spot.stand.at, 'walking');
  }

  private walkTo(w: GirlWorld, at: Vec3, mode: 'walking' | 'leaving'): void {
    const goal = { x: at[0], z: at[2] };
    const path = w.nav?.findPath({ x: this.x, z: this.z }, goal) ?? [goal];
    this.path = path.length ? path : [goal];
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

  /** The clip written while walking ('' forces a write). */
  private stepClip = '';

  private setStep(clip: string, speed: number): void {
    if (this.stepClip === clip) return;
    this.stepClip = clip;
    writeFree(this.entityId, clip, [this.x, 0, this.z], deg(this.yaw), { speed });
  }

  private walk(dt: number, w: GirlWorld): void {
    const target = this.path[0];
    if (!target) {
      if (this.mode === 'leaving') {
        this.gone();
        return;
      }
      this.mode = 'turning';
      this.setStep(TURN_CLIP, 1);
      return;
    }
    const dx = target.x - this.x;
    const dz = target.z - this.z;
    const dist = Math.hypot(dx, dz);
    const want = Math.atan2(dx, dz);
    const d = turnDelta(this.yaw, want);
    // A sharp corner: turn on the spot, stepping (no sliding feet), then walk on.
    if (Math.abs(d) > TURN_IN_PLACE) {
      this.setStep(TURN_CLIP, 1);
      this.yaw += Math.sign(d) * Math.min(Math.abs(d), 4.2 * dt);
      return;
    }
    const pace = (w.registry.get(GIRL_WALK)?.clip?.speed?.female ?? 1.5) * GIRL_WALK_RATE;
    const step = Math.min(dist, pace * dt);
    const nx = dist > 1e-4 ? this.x + (dx / dist) * step : this.x;
    const nz = dist > 1e-4 ? this.z + (dz / dist) * step : this.z;
    // Someone in the way (a step that brings her closer than PERSONAL): wait, then step round them; held up too long,
    // she walks on for a moment. A step away or along them is always allowed.
    this.passing = Math.max(0, this.passing - dt);
    const blocker = this.passing > 0 ? undefined : w.bodies(this.id).find((b) => {
      const next = Math.hypot(b.x - nx, b.z - nz);
      return next < PERSONAL && next < Math.hypot(b.x - this.x, b.z - this.z) - 0.002;
    });
    if (blocker) {
      this.setStep('clip.idle_breathing', 1);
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
    this.setStep(GIRL_WALK, GIRL_WALK_RATE);
    this.yaw += Math.sign(d) * Math.min(Math.abs(d), 6 * dt);
    this.x = nx;
    this.z = nz;
    if (dist - step < 0.04) this.path.shift();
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
      this.path = [p, ...rest];
      return;
    }
  }

  private turn(dt: number, w: GirlWorld): void {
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
    this.apply(w, true);
  }

  /** Her activity pose (and seat) in the document; `transition`: sit or lie down through the engine's transition. */
  private apply(w: GirlWorld, transition: boolean): void {
    const s = this.spot;
    if (!s) return;
    const doc = currentDoc();
    const seat = s.seat ? seatAttachment(doc, w.registry, s.seat.piece, s.seat.anchor, s.clip) : null;
    const upperId = s.upper && w.registry.get(s.upper) ? s.upper : s.upperFallback && w.registry.get(s.upperFallback) ? s.upperFallback : null;
    const stand = { at: [this.x, 0, this.z] as Vec3, yaw: deg(this.yaw) };
    editDoc((d) => {
      const c = d.entities[this.entityId];
      if (c?.kind !== 'character') return;
      c.transform.position = [r4(this.x), 0, r4(this.z)];
      c.transform.rotationDeg = [0, r4(deg(this.yaw)), 0];
      if (seat && transition) sitDownKeys(d, this.entityId, w.sceneT, stand, seat, s.clip);
      else {
        c.attachment = seat ? structuredClone(seat) : null;
        c.pose.clipId = s.clip;
      }
      c.pose.speed = 1;
      c.pose.handProp = s.handProp ?? 'auto';
      c.pose.layers = { ...c.pose.layers, upper: upperId ? { clipId: upperId, weight: 1, speed: 1, offset: 0, loop: true } : null };
      c.pose.lookAt = s.lookAt ? { mode: 'point', point: [...s.lookAt], targetId: null } : { mode: 'none', point: null, targetId: null };
    });
    if (seat && transition) {
      this.mode = 'sittingDown';
      this.timer = s.seat?.anchor.startsWith('lie_') ? LIE_DOWN_SECONDS : SIT_DOWN_SECONDS;
      return;
    }
    this.arrived();
  }

  private arrived(): void {
    this.mode = 'doing';
    this.onArrive?.(this.activity);
  }

  private gone(): void {
    this.mode = 'away';
    this.activity = 'away';
    setVisible(this.entityId, false);
    this.onGone?.();
  }
}

/** Her free-standing clip and spot in one edit (no seat, no layers, no look-at). */
export function writeFree(entityId: string, clipId: string, at: Vec3, yawDeg: number, o: { speed?: number }): void {
  editDoc((d) => {
    const c = d.entities[entityId];
    if (c?.kind !== 'character') return;
    c.attachment = null;
    c.transform.position = [r4(at[0]), 0, r4(at[2])];
    c.transform.rotationDeg = [0, r4(yawDeg), 0];
    c.pose.clipId = clipId;
    c.pose.speed = o.speed ?? 1;
    c.pose.handProp = 'auto';
    c.pose.layers = { ...c.pose.layers, upper: null };
    c.pose.lookAt = { mode: 'none', point: null, targetId: null };
  });
}

export function setVisible(entityId: string, visible: boolean): void {
  editDoc((d) => {
    const c = d.entities[entityId];
    if (c && c.visible !== visible) c.visible = visible;
  });
}

/** A seat on a room piece's anchor, as a snap stores it (TemplateBuilder.seat). */
export function seatAttachment(doc: ReturnType<typeof currentDoc>, registry: AssetRegistry, pieceName: string, anchorId: string, clipId: string): CharacterEntity['attachment'] {
  const piece = Object.values(doc.entities).find((e) => e.kind === 'prop' && e.name === pieceName);
  if (piece?.kind !== 'prop') return null;
  const anchor = (registry.get(piece.assetId)?.anchors as AnchorDef[] | undefined)?.find((a) => a.id === anchorId);
  if (!anchor) return null;
  return snapAttachment({ type: 'furniture', id: piece.id }, anchor, { id: clipId, family: registry.get(clipId)?.clip?.family });
}
