// Follow-up #62 (asked for in chat: "same shots, same beat pattern, too few angles"): the cuts round a fart, in place of
// the one fixed recipe (scene.ts fartCuts: her at −1.6, his face at −0.15, his feet at +2.4, a wide at +4.4, kept for
// the films not yet converted). A Coverage draws one of the named VARIANTS per beat from a seeded shuffle bag (never
// the same variant twice running, never the same opening camera twice running), resolves its roles on the station's
// ShotSet (shots.ts) with fallbacks, jitters every offset inside the variant's ranges, keeps any one camera under a
// share of the screen time, and makes the side profile close-up of his face the most frequent hero shot (the user's
// favourite angle). Every variant has his face on screen for the sniff. Slow camera moves (a push-in on a dedicated
// copy of the camera) are allowed and sparing: the no-glides rule is about characters.
//
// A film in about 30 lines (director.ts wraps exactly this; tools/longFilms/kitDemo.ts is a whole film):
//
//   const t = film(SLUG, NAME, 'night', DURATION);
//   const d = new Director(t);                                            // every stream seeded from the slug
//   const man = t.man('preset.marcus', 'Marcus', 0.3);
//   const her = t.woman('preset.priya', 'Priya', 0.6, 'bralette', true);
//   const other = t.woman('preset.maya', 'Maya', 1.1, 'sports', false);
//   floorLie(t, man, 0, PELVIS, FEET);
//   onFace(t, her, man, 0, [0, 0, 0]);
//   standFromStart(t, other, SPOT, yawToward(SPOT, FACE), DURATION);
//   const shots = makeShots(t, faceSeatShots(floorFace(PELVIS, FEET), FEET, 'crown',
//     { label: 'Marcus', bounds: ROOM, standing: [SPOT], watcher: [SPOT[0], 1.5, SPOT[2]] }));
//   const here = d.station(0, DURATION, shots, { man, rider: her, posture: 'lying' });   // the fills are shot and answered too
//   const who = d.picker([[her, 1]]);                                     // weighted, no repeats: farters, kinds, answers
//   const kinds = d.picker<Kind>([['puff', 3], ['wet', 2], ['squeak', 2], ['sputter', 2], ['silent', 1], ['long', 1]]);
//   t.cut(shots.wide, 0, { force: true });
//   const times = d.times(6, DURATION - 10, { min: 6, max: 8 });          // uneven, no grid
//   times.forEach((at, i) => d.beat(here, who.next(), { t: at, who: 0, kind: kinds.next(), take: d.answer(), laugh: 'none' },
//     { next: times[i + 1] }));                                           // her fart, her face, his answer, the cuts
//   d.life(her, 0, DURATION, { every: [4, 7] });                          // rider business between the farts
//   d.life(other, 0, DURATION);                                           // a bystander: a small action every 8-15 s
//   t.finish(DURATION, { at: DURATION - 3.6, hold: 1.2 });                // fills, then the business, then the track
//
// Without the Director: `const c = new Coverage(t); coverBeat(t, b, shots, c, { next })` after the film's own
// fartBeat / take, and `t.station({ from, to, cover: (b, a) => c.coverBeat(b, shots, { ...a, clear: true }), react })`.
import type { CameraEntity } from '../../src/document/types.ts';
import { type Beat, LongFilm } from './kit.ts';
import { type ShotSet, viewOf } from './shots.ts';
import { Picker, type Rng, rng, ShuffleBag } from './variety.ts';

/** What a variant asks for; each resolves on the ShotSet through a fallback chain (resolve below). */
type Query = 'profile' | 'other' | 'tight' | 'his' | 'her' | 'front' | 'wide' | 'two' | 'top' | 'low' | 'feet' | 'shoulder' | 'watcher' | 'insert';
interface Step { q: Query; at: readonly [number, number]; from?: 'sniff'; push?: 'wide' | 'close' }
interface Variant { name: string; weight: number; needs?: (s: ShotSet) => boolean; steps: readonly Step[] }

/** The pool. Offsets are seconds from the fart (`from: 'sniff'`: from his sniff, 0.6 s after it, 1.8 s for a silent one). */
const POOL: readonly Variant[] = [
  { name: 'heldProfile', weight: 3, steps: [{ q: 'profile', at: [-2.3, -1.5], push: 'close' }] },
  { name: 'herThenProfile', weight: 3, steps: [{ q: 'her', at: [-2.4, -1.3] }, { q: 'profile', at: [-0.4, -0.1] }] },
  { name: 'reactionFirst', weight: 2, steps: [{ q: 'his', at: [-2.3, -1.5] }, { q: 'her', at: [-0.55, -0.25] }, { q: 'profile', at: [0.05, 0.4], from: 'sniff' }] },
  { name: 'topInsert', weight: 1, needs: (s) => !!s.top, steps: [{ q: 'front', at: [-2.1, -1.2] }, { q: 'top', at: [-0.35, -0.1] }, { q: 'profile', at: [0.25, 0.6], from: 'sniff' }] },
  { name: 'widePush', weight: 2, steps: [{ q: 'wide', at: [-2.4, -1.8], push: 'wide' }, { q: 'tight', at: [0.05, 0.4], from: 'sniff' }] },
  { name: 'profileSwap', weight: 2, needs: (s) => !!s.profileL && !!s.profileR, steps: [{ q: 'profile', at: [-1.9, -1.3] }, { q: 'other', at: [0.5, 1.0], from: 'sniff' }] },
  { name: 'feetFirst', weight: 1, needs: (s) => !!s.feet || !!s.low, steps: [{ q: 'feet', at: [-2.1, -1.2] }, { q: 'his', at: [-0.3, -0.05] }, { q: 'profile', at: [0.9, 1.4], from: 'sniff' }] },
  { name: 'lateReveal', weight: 2, steps: [{ q: 'two', at: [-2.2, -1.6] }, { q: 'tight', at: [-0.05, 0.3], from: 'sniff' }] },
  { name: 'overShoulder', weight: 1, needs: (s) => !!s.overShoulder, steps: [{ q: 'shoulder', at: [-2.2, -1.2] }, { q: 'profile', at: [-0.35, -0.05] }] },
  { name: 'twoShotHold', weight: 1, needs: (s) => !!s.twoShot, steps: [{ q: 'two', at: [-2.3, -1.7], push: 'wide' }, { q: 'tight', at: [1.3, 1.8], from: 'sniff' }] },
  { name: 'watcherCutaway', weight: 1, needs: (s) => !!s.watcher, steps: [{ q: 'profile', at: [-1.8, -1.2] }, { q: 'watcher', at: [0.2, 0.4] }, { q: 'tight', at: [0.9, 1.3], from: 'sniff' }] },
  { name: 'lowAngle', weight: 1, needs: (s) => !!s.low, steps: [{ q: 'low', at: [-2.1, -1.5] }, { q: 'profile', at: [0.1, 0.45] }] },
  { name: 'insertFirst', weight: 1, needs: (s) => !!s.inserts?.length, steps: [{ q: 'insert', at: [-2.5, -1.5] }, { q: 'profile', at: [-0.6, -0.25] }] },
  { name: 'classic', weight: 1, steps: [{ q: 'front', at: [-1.9, -1.1] }, { q: 'his', at: [-0.3, -0.1] }] },
];
export const VARIANTS: readonly string[] = POOL.map((v) => v.name);

export interface CoverageOptions {
  /** The most any one camera may take of the covered screen time once 25 s are covered (default 0.25). */
  cap?: number;
  /**
   * The most the side-profile close-ups together (profileL, profileR, profileTight) may take of the covered time once
   * 25 s are covered (default 0.26: the repetition report, tools/repetition.ts, wants 15-35 % of the main act). Past it
   * a hero shot goes to his face from the front quarter (`face`), else the side-on two shot or the low one, until the
   * share is back under.
   */
  profileCap?: number;
  /** How many camera moves the film gets (default 6), at least `moveGap` s apart (default 18). */
  moves?: number;
  moveGap?: number;
}

export interface BeatOptions {
  /** The time of the next fart (and the last one): a relief shot after the answer when there is room. */
  next?: number;
  prev?: number;
  /** A named variant instead of the bag's (a story beat that wants one). */
  variant?: string;
  /** This beat's watcher camera (several watchers: the film names one per beat). */
  watcher?: CameraEntity;
  /** Take the cuts already queued round the beat back first (a fill inside a scripted stretch). */
  clear?: boolean;
}

const MIN_SHOT = 0.9;
const round2 = (v: number): number => Math.round(v * 100) / 100;

export class Coverage {
  /** The film it cuts. */
  readonly film: LongFilm;
  private readonly t: LongFilm;
  private readonly r: Rng;
  private readonly bag: ShuffleBag<{ v: Variant }>;
  private readonly side: Picker<'profileL' | 'profileR'>;
  private readonly relief: Picker<Query>;
  /** The hero shot while the profiles are over their share: mostly his face from the front quarter. */
  private readonly instead: Picker<'face' | 'twoShot' | 'low'>;
  private readonly cap: number;
  private readonly profileCap: number;
  private readonly maxMoves: number;
  private readonly moveGap: number;
  private readonly seconds = new Map<string, number>();
  private readonly used = new Map<string, number>();
  private total = 0;
  private lastVariant = '';
  private lastOpening = '';
  private lastRelief = '';
  private lastInsert = -1;
  /** A pushed copy's source camera (by id): a copy counts as its source. */
  private readonly origin = new Map<string, string>();
  private moves = 0;
  private lastMove = -Infinity;
  /** The last shot noted and the end it was counted to (it really runs on to the next cut laid). */
  private open: { id: string; end: number } | null = null;

  constructor(t: LongFilm, seed: number | string = t.slug, o: CoverageOptions = {}) {
    this.t = t;
    this.film = t;
    this.r = rng(typeof seed === 'string' ? `${seed}/coverage` : seed);
    // The weight is the number of times a variant is in the bag per round.
    this.bag = new ShuffleBag(POOL.flatMap((v) => Array.from({ length: v.weight }, () => ({ v }))), this.r.fork('variants'));
    this.side = Picker.even(['profileL', 'profileR'] as const, this.r.fork('sides'));
    this.relief = new Picker<Query>([['wide', 3], ['two', 3], ['her', 3], ['front', 2], ['shoulder', 2], ['low', 2], ['top', 1], ['insert', 2], ['watcher', 2]], this.r.fork('relief'));
    this.instead = new Picker([['face', 3], ['twoShot', 2], ['low', 1]] as const, this.r.fork('instead'), 0);
    this.cap = o.cap ?? 0.25;
    this.profileCap = o.profileCap ?? 0.26;
    this.maxMoves = o.moves ?? 6;
    this.moveGap = o.moveGap ?? 18;
  }

  /** The shot running at `t` (the film's queued cuts, the script's own included): its camera (a copy: its source) and start. */
  private running(t: number): { id: string; at: number } | null {
    const c = this.t.cutBefore(t);
    return c && { id: this.origin.get(c.camera.id) ?? c.camera.id, at: c.at };
  }

  private over(cam: CameraEntity): boolean {
    return this.total > 25 && (this.seconds.get(cam.id) ?? 0) / this.total > this.cap;
  }

  /**
   * Whether the side profiles have had their share (profileCap) of the film as queued so far, the script's own cuts
   * and the fills included: every queued shot runs to the next one (a shot counts for 12 s at most).
   */
  private profiled(s: ShotSet): boolean {
    const profiles = new Set([s.profileL, s.profileR, s.profileTight].flatMap((c) => (c ? [c.id] : [])));
    const cuts = this.t.queuedCuts();
    let total = 0;
    let seconds = 0;
    cuts.forEach((c, i) => {
      const length = Math.min(12, (cuts[i + 1]?.at ?? c.at + 3) - c.at);
      total += length;
      if (profiles.has(this.origin.get(c.camera.id) ?? c.camera.id)) seconds += length;
    });
    return total > 25 && seconds / total > this.profileCap;
  }

  /** The cameras a query may use on this set, best first. */
  private chain(q: Query, s: ShotSet, o: BeatOptions, profile: CameraEntity | undefined): Array<CameraEntity | undefined> {
    const sides = (): Array<CameraEntity | undefined> => {
      const first = this.side.next((x) => !!s[x]);
      return [s[first], s[first === 'profileL' ? 'profileR' : 'profileL']];
    };
    const anySide = !!s.profileL || !!s.profileR;
    // The profiles have had their share: his face from the front quarter, the side-on two shot or the low one instead.
    if ((q === 'profile' || q === 'tight') && this.profiled(s)) {
      const first = this.instead.next((x) => !!s[x]);
      return [s[first], s.face, s.twoShot, s.low, ...(anySide ? sides() : []), s.profileTight];
    }
    switch (q) {
      case 'profile': return anySide ? [...sides(), s.profileTight, s.face] : [s.profileTight, s.face];
      case 'other': return [s.profileL, s.profileR].filter((c) => c !== profile);
      case 'tight': return anySide ? [s.profileTight, ...sides(), s.face] : [s.profileTight, s.face];
      case 'his': return [s.face, s.profileTight, s.low];
      case 'her': return [s.herFace, s.front, s.twoShot, s.wide];
      case 'front': return [s.front, s.herFace, s.twoShot, s.wide];
      case 'wide': return [s.wide, s.twoShot];
      case 'two': return [s.twoShot, s.wide, s.front];
      case 'top': return [s.top];
      case 'low': return [s.low];
      case 'feet': return [s.feet, s.low, s.twoShot];
      case 'shoulder': return [s.overShoulder];
      case 'watcher': return [o.watcher ?? s.watcher];
      case 'insert': {
        const list = s.inserts ?? [];
        if (!list.length) return [];
        this.lastInsert = (this.lastInsert + 1 + this.r.int(Math.max(1, list.length - 1))) % list.length;
        return [list[this.lastInsert], ...list];
      }
    }
  }

  /** The camera of a query: not an excluded one, under the share cap when another will do. */
  private resolve(q: Query, s: ShotSet, o: BeatOptions, profile: CameraEntity | undefined, exclude: ReadonlySet<string>): CameraEntity | null {
    const open = this.chain(q, s, o, profile).filter((c): c is CameraEntity => !!c && !exclude.has(c.id));
    return open.find((c) => !this.over(c)) ?? open[0] ?? null;
  }

  /** The cuts round the fart `b` on the station's `shots`. Returns the variant's name. */
  coverBeat(b: Beat, shots: ShotSet, o: BeatOptions = {}): string {
    const sniff = LongFilm.reach(b) - 0.8;
    // A fill's window: not the hero cuts of the fart before it, not the opening of the one after.
    if (o.clear) this.t.dropCuts(Math.max(b.t - 3.4, (o.prev ?? -Infinity) + 2.6), Math.min(b.t + sniff + 3.2, (o.next ?? Infinity) - 2.65));
    const set: ShotSet = o.watcher ? { ...shots, watcher: o.watcher } : shots;
    const tried = new Set<string>();
    for (let attempt = 0; attempt < POOL.length * 2; attempt++) {
      const strict = attempt < POOL.length;
      if (!strict && attempt === POOL.length) tried.clear();
      let v: Variant | undefined;
      if (o.variant) v = POOL.find((x) => x.name === o.variant);
      else {
        const ok = (x: { v: Variant }): boolean => !tried.has(x.v.name) && (x.v.needs?.(set) ?? true) && (!strict || x.v.name !== this.lastVariant);
        try {
          v = this.bag.next(ok).v;
        } catch {
          continue;
        }
      }
      if (!v) throw new Error(`${this.t.slug}: no coverage variant ${o.variant}`);
      tried.add(v.name);
      const plan = this.plan(v, b, set, sniff, o, strict && !o.variant);
      if (!plan) {
        if (o.variant) throw new Error(`${this.t.slug}: the ${v.name} coverage needs a shot this station does not have`);
        continue;
      }
      this.lay(plan, b, o);
      this.lastVariant = v.name;
      this.used.set(v.name, (this.used.get(v.name) ?? 0) + 1);
      return v.name;
    }
    throw new Error(`${this.t.slug}: no coverage fits the fart at ${b.t} s`);
  }

  private plan(v: Variant, b: Beat, s: ShotSet, sniff: number, o: BeatOptions, strict: boolean): Array<{ cam: CameraEntity; at: number; push?: 'wide' | 'close' }> | null {
    const out: Array<{ cam: CameraEntity; at: number; push?: 'wide' | 'close' }> = [];
    let profile: CameraEntity | undefined;
    // The opening: not the camera that opened the last beat, not the one already running.
    const taken = new Set<string>(strict ? [this.lastOpening, this.running(b.t - 1.2)?.id ?? ''] : []);
    for (const [i, step] of v.steps.entries()) {
      const cam = this.resolve(step.q, s, o, profile, i === 0 ? taken : new Set(out.length ? [out[out.length - 1]!.cam.id] : []));
      if (!cam) return null;
      if (step.q === 'profile' || step.q === 'tight') profile = cam;
      const at = round2(b.t + (step.from === 'sniff' ? sniff : 0) + this.r.range(step.at[0], step.at[1]));
      out.push({ cam, at, ...(step.push ? { push: step.push } : {}) });
    }
    // His legs at a gag or a protest (the kicks), then back to his face.
    const last = out[out.length - 1]!;
    const roomy = (o.next ?? Infinity) - b.t >= 7.2;
    if ((b.take === 'gag' || b.take === 'protest') && s.feet && roomy && !out.some((x) => x.cam === s.feet) && last.at <= b.t + sniff + 0.4 && this.r.chance(0.45)) {
      const kick = round2(Math.max(last.at + 1.4, b.t + this.r.range(1.6, 2.2)));
      out.push({ cam: s.feet, at: kick }, { cam: last.cam, at: round2(kick + this.r.range(1.3, 1.7)) });
    }
    // Relief once his answer is over, when the next fart leaves room: mostly one shot, now and then none (the hero
    // shot holds) or two quick ones, so the shot lengths do not settle on one value (the report's spread).
    const end = out[out.length - 1]!;
    const at = round2(Math.max(end.at + 1.6, b.t + sniff + this.r.range(2.6, 4.6)));
    const room = o.next === undefined ? 0 : o.next - 2.6 - at;
    const count = room < 1.1 ? 0 : this.r.pick([0, 1, 1, 2, 2] as const);
    const inPlan = new Set(out.map((x) => x.cam.id));
    for (let n = 0; n < count; n++) {
      const start = n === 0 ? at : round2(at + this.r.range(1.0, 1.5));
      if (n > 0 && room - (start - at) < 1.2) break;
      inPlan.add(this.lastRelief);
      let cam: CameraEntity | null = null;
      for (let k = 0; k < 6 && !cam; k++) cam = this.resolve(this.relief.next(), s, o, profile, inPlan);
      if (!cam) break;
      out.push({ cam, at: start });
      this.lastRelief = cam.id;
    }
    return out;
  }

  private lay(plan: ReadonlyArray<{ cam: CameraEntity; at: number; push?: 'wide' | 'close' }>, b: Beat, o: BeatOptions): void {
    const steps = plan.map((x) => ({ ...x }));
    // Not on top of the shot that is running (the last beat's last cut): the opening waits, or goes.
    const first = steps[0]!;
    let waited = false;
    const prior = this.running(first.at + MIN_SHOT + 0.3);
    if (prior && prior.at > 0 && first.at < prior.at + MIN_SHOT + 0.3) {
      first.at = round2(prior.at + MIN_SHOT + 0.3);
      waited = true;
    }
    // An opening that waited into the next cut goes (his face must be on at the fart); later cuts keep their distance.
    if (waited && steps.length > 1 && steps[1]!.at - first.at < MIN_SHOT && steps[1]!.at <= b.t + 0.6) steps.splice(0, 1);
    for (let i = 1; i < steps.length; i++) {
      if (steps[i]!.at - steps[i - 1]!.at < MIN_SHOT) steps[i]!.at = round2(steps[i - 1]!.at + MIN_SHOT);
    }
    this.lastOpening = steps[0]!.cam.id;
    // A fart with no cut of its own from 2 s before to 3 s after plays on one held shot: say so (LongFilm.holdCut).
    if (!steps.some((x) => x.at >= b.t - 2 && x.at <= b.t + 3)) this.t.holdCut(b.t);
    // The shot before this beat ran on until now, not to its estimated end (beats laid in time order; a fill is not).
    const gap = this.open ? steps[0]!.at - this.open.end : 0;
    if (this.open && gap > 0 && gap < 12) this.note(this.open.id, this.open.end, steps[0]!.at);
    steps.forEach((x, i) => {
      const until = steps[i + 1]?.at ?? Math.min(x.at + 4, Math.max(x.at + 1.5, (o.next ?? x.at + 4) - 2));
      let cam = x.cam;
      if (x.push && until - x.at >= 3 && this.moves < this.maxMoves && x.at - this.lastMove >= this.moveGap && this.r.chance(x.push === 'wide' ? 0.8 : 0.4)) cam = this.pushed(x.cam, x.at, until - x.at, x.push);
      this.t.cut(cam, x.at);
      this.note(x.cam.id, x.at, until);
      this.open = { id: x.cam.id, end: until };
    });
  }

  /** A dedicated copy of the camera with a slow push-in (a move keys the camera's own transform). */
  private pushed(cam: CameraEntity, at: number, length: number, kind: 'wide' | 'close'): CameraEntity {
    this.moves += 1;
    this.lastMove = at;
    const v = viewOf(cam);
    const copy = this.t.shotCamera(`${cam.name} · push ${this.moves}`, v.eye, v.target, cam.focalLengthMm);
    this.origin.set(copy.id, cam.id);
    this.t.move(copy, 'pushIn', round2(at + 0.1), { duration: round2(Math.min(5, length + 0.3)), intensity: kind === 'wide' ? round2(this.r.range(0.25, 0.4)) : round2(this.r.range(0.05, 0.09)) });
    return copy;
  }

  private note(id: string, at: number, until: number): void {
    const length = Math.max(0, until - at);
    this.seconds.set(id, (this.seconds.get(id) ?? 0) + length);
    this.total += length;
  }

  /**
   * Shots over a stretch with no fart (talk, a wait, business): a different non-hero camera every `min`–`max` s from
   * `from` to `to`, never the one before. In place of a fixed "wide at +9.6".
   */
  between(from: number, to: number, shots: ShotSet, o: { min?: number; max?: number; watcher?: CameraEntity } = {}): void {
    const set: ShotSet = o.watcher ? { ...shots, watcher: o.watcher } : shots;
    let at = from;
    while (to - at >= MIN_SHOT + 0.4) {
      const exclude = new Set([this.lastRelief, this.running(at)?.id ?? '']);
      let cam: CameraEntity | null = null;
      for (let k = 0; k < 8 && !cam; k++) cam = this.resolve(this.relief.next(), set, {}, undefined, exclude);
      const length = this.r.range(o.min ?? 2.4, o.max ?? 4.2);
      if (cam) {
        this.t.cut(cam, round2(at));
        this.note(cam.id, at, Math.min(to, at + length));
        this.open = { id: cam.id, end: Math.min(to, at + length) };
        this.lastRelief = cam.id;
      }
      at += length;
    }
  }

  /** What was laid: how often each variant came, and each camera's share of the covered time (by entity id). */
  report(): { variants: Record<string, number>; share: Record<string, number>; moves: number } {
    const share: Record<string, number> = {};
    for (const [id, s] of this.seconds) share[id] = this.total ? Math.round((s / this.total) * 1000) / 1000 : 0;
    return { variants: Object.fromEntries(this.used), share, moves: this.moves };
  }
}

/** The cuts round the fart `b` (the replacement for fartCuts): `picker` is the film's Coverage. */
export function coverBeat(t: LongFilm, b: Beat, shots: ShotSet, picker: Coverage, o: BeatOptions = {}): string {
  if (picker.film !== t) throw new Error(`${t.slug}: the coverage belongs to another film`);
  return picker.coverBeat(b, shots, o);
}
