// Who is in the house (docs/GAME_PLAN.md §4.1, §9): every girl as a `Girl`, the spots they hold (two girls never share
// a seat), their days, and the friends coming and going through the front door. Sophie and Chiara live here; Kiki,
// Elena and Maya drop by. Each girl follows her plan for the day (lane LA's `planDay`, core/day.ts: what she does when,
// by period, weekday and her habits); a spot already taken or something this house cannot stage falls back to the
// weighted pick (core/schedule.ts). Sophie is always home; the sister goes out now and then and spends the night in
// her own room (out of sight: she leaves through the front of the house), never in their bed. The friends' visits come
// from lane LA's director (`SceneHost.visit`); without it (scripted checks, random events off) a local plan brings a
// friend or two over on most afternoons and evenings (`autoVisits`).
import type { AssetRegistry } from '../../assets/registry.ts';
import { DAY, dayOf, hourOf, minuteOfDay } from '../core/clock.ts';
import { type ActivityId, GIRL_IDS, type GirlId, type GirlView, type RoomId, SISTER } from '../core/contracts.ts';
import { type DaySlot, planDay, slotAt } from '../core/day.ts';
import type { NavGrid } from '../core/nav.ts';
import { rand, type Rand, seedOf } from '../core/random.ts';
import { nextActivity, type Planned, RESIDENTS } from '../core/schedule.ts';
import type { SaveState } from '../core/types.ts';
import { GIRL_ENTITY } from '../data/cast.ts';
import { Girl, type GirlWorld } from './girl.ts';

export interface HouseholdCtx {
  time: () => number;
  sceneT: () => number;
  nav: NavGrid | null;
  registry: AssetRegistry;
  /** His floor spot (the girls keep clear of him). */
  him: () => { x: number; z: number };
}

/** A friend's visit today: [arrive, leave] in minutes of the day. */
export interface Visit {
  girl: GirlId;
  arrive: number;
  leave: number;
}

const FRIENDS: readonly GirlId[] = ['kiki', 'elena', 'maya'];

/** What this house can stage for her (the sister is never in their bed: no sleep, no bed phone there). */
export function stageable(girl: GirlId, a: ActivityId): boolean {
  if (a === 'away') return false;
  return !(girl === SISTER && (a === 'sleep' || a === 'bed_phone'));
}

/** The sister is out (her plan says away) or in her own room for the night (her plan's sleep). */
export const sisterOutIn = (slot: DaySlot): boolean => slot.activity === 'away' || slot.activity === 'sleep';

/**
 * The friends who come over on `day` (seeded): on weekdays one or two in the afternoon or the evening, at the weekend
 * up to three from late morning; a visit lasts 2 to 5 hours and ends by 23:30. Pure.
 */
export function visitsFor(day: number, seed: number): Visit[] {
  const r = rand(seedOf('visits', day, seed));
  const weekend = (day - 1) % 7 >= 5;
  const out: Visit[] = [];
  for (const girl of FRIENDS) {
    if (r() > (weekend ? 0.7 : 0.45)) continue;
    const arrive = Math.round((weekend ? 11 : 15) * 60 + r() * (weekend ? 8 : 5) * 60);
    const leave = Math.min(23.5 * 60, arrive + Math.round(120 + r() * 180));
    if (leave - arrive >= 60) out.push({ girl, arrive, leave });
  }
  return out;
}

export class Household {
  readonly girls = new Map<GirlId, Girl>();
  private readonly claims = new Map<GirlId, string>();
  private readonly rands = new Map<GirlId, Rand>();
  /** The local visit plan drives the friends (off once the director sends `visit` events). */
  autoVisits = true;
  private visitDay = -1;
  private visits: Visit[] = [];
  /** Each girl's plan for the day (residents from midnight, a friend from when her visit began). */
  private readonly plans = new Map<GirlId, { day: number; plan: DaySlot[] }>();

  constructor(private readonly ctx: HouseholdCtx, private readonly seed: number) {
    for (const id of GIRL_IDS) {
      this.girls.set(id, new Girl(id, GIRL_ENTITY[id]));
      this.rands.set(id, rand(seedOf('schedule', id, seed)));
    }
  }

  get(id: GirlId): Girl {
    return this.girls.get(id)!;
  }

  /** The girls in the house now. */
  present(): Girl[] {
    return [...this.girls.values()].filter((g) => g.present);
  }

  /** The world a girl sees this frame. */
  world(): GirlWorld {
    return {
      time: this.ctx.time(),
      sceneT: this.ctx.sceneT(),
      nav: this.ctx.nav,
      registry: this.ctx.registry,
      bodies: (except) => {
        const out: Array<{ x: number; z: number }> = [this.ctx.him()];
        for (const g of this.girls.values()) if (g.id !== except && g.present) out.push({ x: g.x, z: g.z });
        return out;
      },
      claim: (girl, key) => {
        for (const [other, k] of this.claims) if (other !== girl && k === key) return false;
        this.claims.set(girl, key);
        return true;
      },
      release: (girl) => {
        this.claims.delete(girl);
      },
      next: (girl, time, prev) => this.planned(girl, time, prev),
    };
  }

  /** Her plan for the day of `time` (lane LA's planDay; a friend's from when she came in). */
  planFor(girl: GirlId, time: number): DaySlot[] {
    const day = dayOf(time);
    const cached = this.plans.get(girl);
    if (cached && cached.day === day) return cached.plan;
    const m = minuteOfDay(time);
    const visit = RESIDENTS.includes(girl) ? [] : [{ girl, from: Math.min(Math.floor(m / 5) * 5, DAY - 60), to: DAY - 15 }];
    const plan = planDay(girl, day, this.seed, visit);
    this.plans.set(girl, { day, plan });
    return plan;
  }

  /** Her next activity: the plan's slot now, or (a spot taken, or nothing to stage) the weighted pick. */
  private planned(girl: GirlId, time: number, prev: ActivityId | null): Planned {
    const m = minuteOfDay(time);
    const slot = slotAt(this.planFor(girl, time), m);
    if (stageable(girl, slot.activity) && slot.activity !== prev) return { id: slot.activity, minutes: Math.max(8, slot.to - m) };
    return nextActivity(time, prev, this.rands.get(girl)!, girl);
  }

  /** The sister is out or in her own room now (her plan). */
  sisterAway(time: number): boolean {
    return sisterOutIn(slotAt(this.planFor(SISTER, time), minuteOfDay(time)));
  }

  /**
   * Who is home when free roam starts (or resumes) at `time`: the residents, the friends whose visit is on; each settled
   * into an activity at once. `keep` girls already in the house (a session's cast) stay where they are.
   */
  settleAll(time: number, place: (g: Girl) => boolean = () => false): void {
    const w = this.world();
    this.planVisits(time);
    const m = minuteOfDay(time);
    for (const g of this.girls.values()) {
      const visiting = this.visits.some((v) => v.girl === g.id && m >= v.arrive && m < v.leave) || (!this.autoVisits && g.present && !RESIDENTS.includes(g.id));
      const home = g.id === SISTER ? !this.sisterAway(time) : RESIDENTS.includes(g.id) || visiting;
      if (!home) {
        g.mode = 'away';
        g.activity = 'away';
        continue;
      }
      if (place(g)) continue;
      const plan = w.next(g.id, time, null);
      if (!g.settle(w, plan.id, time + plan.minutes)) g.settle(w, 'phone', time + 20);
    }
  }

  /** One frame: everyone present moves; the visit plan brings friends in and sends them home; the sister comes and goes. */
  tick(dt: number): void {
    const w = this.world();
    if (this.autoVisits) this.followVisits(w);
    this.followSister(w);
    for (const g of this.girls.values()) g.update(dt, w);
  }

  /** The sister goes out (or to her room for the night) and comes back as her plan says. */
  private followSister(w: GirlWorld): void {
    const g = this.get(SISTER);
    const away = this.sisterAway(w.time);
    if (away && g.present && g.mode !== 'leaving' && g.mode !== 'busy') g.leave(w);
    else if (!away && g.mode === 'away') g.arrive(w);
  }

  private planVisits(time: number): void {
    const day = dayOf(time);
    if (day === this.visitDay) return;
    this.visitDay = day;
    this.visits = visitsFor(day, this.seed);
  }

  private followVisits(w: GirlWorld): void {
    this.planVisits(w.time);
    const m = minuteOfDay(w.time);
    for (const v of this.visits) {
      const g = this.get(v.girl);
      if (!g.present && m >= v.arrive && m < v.arrive + 30 && m < v.leave) {
        this.plans.delete(g.id);
        g.arrive(w);
      }
      else if (g.present && m >= v.leave && g.mode !== 'leaving' && g.mode !== 'busy') g.leave(w);
    }
  }

  /** A girl arrives now (or leaves); resolves when she is in (at her first activity) or out of the door. */
  visit(girl: GirlId, arrive: boolean): Promise<void> {
    const g = this.get(girl);
    const w = this.world();
    if (arrive === g.present) return Promise.resolve();
    return new Promise((resolve) => {
      if (arrive) {
        // A friend's plan starts from when she comes in.
        if (!RESIDENTS.includes(girl)) this.plans.delete(girl);
        const prev = g.onArrive;
        g.onArrive = (a) => {
          g.onArrive = prev;
          prev?.(a);
          resolve();
        };
        g.arrive(w);
      } else {
        g.onGone = () => {
          g.onGone = null;
          resolve();
        };
        g.leave(w);
      }
    });
  }

  /** What the director sees of every girl (the save holds their gas and mood). */
  views(save: SaveState, roomOf: (x: number, z: number) => RoomId | null): GirlView[] {
    return GIRL_IDS.map((id) => {
      const g = this.get(id);
      const s = save.girls[id];
      return {
        id, home: g.present, activity: g.present ? g.activity : null, room: g.present ? roomOf(g.x, g.z) : null,
        gas: s.gas, mood: s.mood, flavour: s.flavour,
      };
    });
  }
}

export { DAY, hourOf };
