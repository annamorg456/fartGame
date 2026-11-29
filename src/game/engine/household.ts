// Who is in the house on the lean runtime besides Sophie (E2A, ported from E2's paused work; docs/GAME_PLAN.md §4.1,
// §9; the studio's world/household.ts): the sister and the friends as LeanGirls, the spots they hold (two girls never
// share a seat; Sophie's spot counts as taken), their days (lane LA's planDay; a spot taken or something this house
// cannot stage falls back to the weighted pick), and the friends coming and going through the front door. Sophie (always
// home) stays engine/sophie.ts. The sister lives here: she goes out now and then and spends the night in her own room
// upstairs (out of sight), never in their bed. Kiki, Elena and Maya drop by (each loaded when she first comes). The
// director brings the friends (`visit`, `autoVisits` off); without it (events off, scripted checks) a local plan brings
// one or two on most afternoons and evenings. No React.
import { DAY, dayOf, minuteOfDay } from '../core/clock.ts';
import { type ActivityId, type GirlId, type GirlView, type RoomId, SISTER } from '../core/contracts.ts';
import { type DaySlot, planDay, slotAt } from '../core/day.ts';
import type { NavGrid } from '../core/nav.ts';
import { rand, type Rand, seedOf } from '../core/random.ts';
import { nextActivity, type Planned, RESIDENTS } from '../core/schedule.ts';
import type { SaveState } from '../core/types.ts';
import type { ActivitySpot } from '../data/activities.ts';
import { leanStageable, sisterOutIn, type Visit, visitOn, visitsFor } from '../world/householdRules.ts';
import { planSpotSniff, type SpotSniff } from '../world/sniffSpots.ts';
import type { LeanCharacter } from './character.ts';
import type { ClipSet } from './clips.ts';
import { type GirlWorld, LeanGirl } from './girl.ts';

/** The girls this household runs (Sophie is engine/sophie.ts). */
export const OTHER_GIRLS: readonly GirlId[] = ['chiara', 'kiki', 'elena', 'maya'];

export interface HouseholdCtx {
  time: () => number;
  nav: () => NavGrid | null;
  /** His floor spot (the girls keep clear of him). */
  him: () => { x: number; z: number };
  /** Sophie's floor spot and the spot she holds or walks to (its key), or null. */
  sophie: () => { x: number; z: number; spot: string | null; shown?: boolean } | null;
  /** Loads a girl's character (dressed for free roam, in the scene, hidden) and her clip set. */
  load: (id: GirlId) => Promise<{ c: LeanCharacter; set: ClipSet }>;
}

export class LeanHousehold {
  private readonly girls = new Map<GirlId, LeanGirl>();
  private readonly loading = new Map<GirlId, Promise<LeanGirl | null>>();
  private readonly claims = new Map<GirlId, string>();
  private readonly rands = new Map<GirlId, Rand>();
  /** The local visit plan drives the friends (off while the director sends `visit` events). */
  autoVisits = true;
  private visitDay = -1;
  private visits: Visit[] = [];
  private readonly plans = new Map<GirlId, { day: number; plan: DaySlot[] }>();
  /** A scene holds everyone (the schedule waits, the girls not in it are hidden). */
  private frozen = false;
  /** The Sniff staging of each spot (world/sniffSpots.ts on the walking grid), worked out once. */
  private readonly stagings = new Map<string, SpotSniff | null>();

  constructor(private readonly ctx: HouseholdCtx, private readonly seed: number) {
    for (const id of OTHER_GIRLS) this.rands.set(id, rand(seedOf('schedule', id, seed)));
  }

  /** The girl (loaded), or null when she has never come in. */
  get(id: GirlId): LeanGirl | null {
    return this.girls.get(id) ?? null;
  }

  /** Her character and clips, loaded once (she stays hidden until she arrives or is settled); null when not baked. */
  ensure(id: GirlId): Promise<LeanGirl | null> {
    const have = this.girls.get(id);
    if (have) return Promise.resolve(have);
    let p = this.loading.get(id);
    if (!p) {
      p = this.ctx.load(id).then(({ c, set }) => {
        const g = new LeanGirl(id, c, set);
        g.sniffPlan = (activity, spot) => this.staging(activity, spot);
        c.setVisible(false);
        this.girls.set(id, g);
        return g;
      }).catch((e: unknown) => {
        console.warn(`${id} could not be loaded`, e);
        return null;
      });
      this.loading.set(id, p);
    }
    return p;
  }

  /** The Sniff staging at a spot (null: none, or no walking grid). */
  staging(activity: ActivityId, spot: ActivitySpot): SpotSniff | null {
    const key = `${activity}@${spot.key}`;
    if (this.stagings.has(key)) return this.stagings.get(key)!;
    const nav = this.ctx.nav();
    if (!nav) return null;
    const plan = planSpotSniff(activity, spot, nav);
    this.stagings.set(key, plan);
    return plan;
  }

  /** The girls in the house now (besides Sophie). */
  present(): LeanGirl[] {
    return [...this.girls.values()].filter((g) => g.present);
  }

  all(): LeanGirl[] {
    return [...this.girls.values()];
  }

  /** The world a girl sees this frame. */
  world(): GirlWorld {
    return {
      time: this.ctx.time(),
      nav: this.ctx.nav(),
      bodies: (except) => {
        const out: Array<{ x: number; z: number }> = [this.ctx.him()];
        const s = this.ctx.sophie();
        if (s) out.push(s);
        for (const g of this.girls.values()) if (g.id !== except && g.present) out.push({ x: g.x, z: g.z });
        return out;
      },
      claim: (girl, key) => this.claim(girl, key),
      release: (girl) => {
        this.claims.delete(girl);
      },
      next: (girl, time, prev) => this.planned(girl, time, prev),
    };
  }

  /** Takes a spot for a girl (false when another girl or Sophie has it). */
  private claim(girl: GirlId, key: string): boolean {
    // (E3A: in a scene a girl out of the shot does not keep her seat from one who watches from it.)
    const s = this.ctx.sophie();
    if (s?.spot === key && !(this.frozen && s.shown === false)) return false;
    for (const [other, k] of this.claims) if (other !== girl && k === key && !(this.frozen && !this.girls.get(other)?.c.group.visible)) return false;
    this.claims.set(girl, key);
    return true;
  }

  /** Whether one of these girls holds a spot (Sophie keeps clear of it). */
  taken(key: string): boolean {
    for (const k of this.claims.values()) if (k === key) return true;
    return false;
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

  private planned(girl: GirlId, time: number, prev: ActivityId | null): Planned {
    const m = minuteOfDay(time);
    const slot = slotAt(this.planFor(girl, time), m);
    if (leanStageable(girl, slot.activity) && slot.activity !== prev) return { id: slot.activity, minutes: Math.max(8, slot.to - m) };
    // The weighted pick, never the fridge (a few tries; the phone at worst).
    const r = this.rands.get(girl)!;
    for (let i = 0; i < 6; i++) {
      const p = nextActivity(time, prev, r, girl);
      if (leanStageable(girl, p.id)) return p;
    }
    return { id: 'phone', minutes: 20 };
  }

  sisterAway(time: number): boolean {
    return sisterOutIn(slotAt(this.planFor(SISTER, time), minuteOfDay(time)));
  }

  /** Who should be home at `time`: the sister by her plan, the friends whose visit is on (or the director's guests). */
  private homeAt(id: GirlId, time: number, wasPresent: boolean): boolean {
    if (id === SISTER) return !this.sisterAway(time);
    return visitOn(this.visits, id, minuteOfDay(time)) || (!this.autoVisits && wasPresent);
  }

  /** Today's local visit plan (the dev hooks, the checks). */
  visitPlan(time: number): readonly Visit[] {
    this.planVisits(time);
    return this.visits;
  }

  /**
   * Everyone settled into an activity at once (free roam starts or resumes at `time`): the sister when she is home, the
   * friends whose visit is on (loaded first).
   */
  async settleAll(time: number): Promise<void> {
    this.planVisits(time);
    this.frozen = false;
    const want = OTHER_GIRLS.filter((id) => this.homeAt(id, time, !!this.girls.get(id)?.present));
    await Promise.all(want.map((id) => this.ensure(id)));
    const w = this.world();
    for (const g of this.girls.values()) {
      if (!want.includes(g.id)) {
        g.vanish(w);
        continue;
      }
      const plan = w.next(g.id, time, null);
      if (!g.settle(w, plan.id, time + plan.minutes)) g.settle(w, 'phone', time + 20);
    }
  }

  /** One frame: everyone present moves; the visit plan brings friends in and sends them home; the sister comes and goes. */
  tick(dt: number, held: (g: LeanGirl) => boolean): void {
    if (this.frozen) return;
    const w = this.world();
    if (this.autoVisits) this.followVisits(w);
    this.followSister(w);
    for (const g of this.girls.values()) {
      g.held = held(g);
      g.frame(dt, w);
    }
  }

  private followSister(w: GirlWorld): void {
    const g = this.girls.get(SISTER);
    const away = this.sisterAway(w.time);
    if (!g) {
      if (!away) void this.ensure(SISTER);
      return;
    }
    if (away && g.present && g.mode !== 'leaving' && g.mode !== 'busy' && g.mode !== 'farting') g.leave(w);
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
      const g = this.girls.get(v.girl);
      if ((!g || !g.present) && m >= v.arrive && m < v.arrive + 30 && m < v.leave) {
        if (!g && this.loading.has(v.girl)) continue;
        void this.ensure(v.girl).then((x) => {
          if (!x || x.present || this.frozen) return;
          this.plans.delete(x.id);
          x.arrive(this.world());
        });
      } else if (g?.present && m >= v.leave && g.mode !== 'leaving' && g.mode !== 'busy' && g.mode !== 'farting') g.leave(w);
    }
  }

  /** A girl arrives now (or leaves): resolves when she is in (at her first activity) or out of the door. */
  async visit(girl: GirlId, arrive: boolean): Promise<void> {
    const g = arrive ? await this.ensure(girl) : this.girls.get(girl);
    if (!g || arrive === g.present) return;
    const w = this.world();
    await new Promise<void>((resolve) => {
      // A visit never hangs the director: at most 40 s of walking.
      const timer = window.setTimeout(resolve, 40_000);
      const done = (): void => {
        window.clearTimeout(timer);
        resolve();
      };
      if (arrive) {
        if (!RESIDENTS.includes(girl)) this.plans.delete(girl);
        const prev = g.onArrive;
        g.onArrive = (a) => {
          g.onArrive = prev;
          prev?.(a);
          done();
        };
        g.arrive(w);
      } else {
        g.onGone = () => {
          g.onGone = null;
          done();
        };
        g.leave(w);
      }
    });
  }

  /** A scene starts: everyone holds; only `keep` stay visible (the others are out of the shot). */
  freeze(keep: readonly GirlId[] = []): void {
    this.frozen = true;
    for (const g of this.girls.values()) {
      g.hold();
      if (!keep.includes(g.id)) g.c.setVisible(false);
    }
  }

  /** Back to free roam after a scene: everyone present back at her spot (or on to the next activity). */
  thaw(): void {
    this.frozen = false;
    const w = this.world();
    // E3A: a watcher may have sat in someone's seat: spots are claimed again, whoever finds hers taken goes elsewhere.
    this.claims.clear();
    for (const g of this.girls.values()) {
      if (!g.present) {
        // (A girl a scene loaded who is not in the house.)
        g.c.setVisible(false);
        continue;
      }
      g.c.setVisible(true);
      if (g.spot && !this.claim(g.id, g.spot.key)) {
        const plan = w.next(g.id, w.time, g.activity);
        if (!g.settle(w, plan.id, w.time + plan.minutes)) g.settle(w, 'phone', w.time + 20);
        continue;
      }
      g.resume(w);
    }
  }

  /** What the director sees of these girls (the save holds their gas and mood). */
  views(save: SaveState, roomOf: (x: number, z: number) => RoomId | null): GirlView[] {
    return OTHER_GIRLS.map((id) => {
      const g = this.girls.get(id);
      const s = save.girls[id];
      const home = !!g?.present;
      return {
        id, home, activity: home ? g!.activity : null, room: home ? roomOf(g!.x, g!.z) : null,
        gas: s.gas, mood: s.mood, flavour: s.flavour,
      };
    });
  }

  /** Friends go home overnight (the night's sleep); the sister to her room. */
  sendFriendsHome(): void {
    const w = this.world();
    for (const g of this.girls.values()) if (g.present && !RESIDENTS.includes(g.id)) g.vanish(w);
  }
}
