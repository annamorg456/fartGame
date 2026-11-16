// Follow-up #62 (asked for in chat: "repetitive and unnatural"): what the people do between the farts. Until now every
// woman carried one smirk and one pose for minutes, and anyone waiting stood on clip.idle_breathing with nothing else.
// (1) Business.look: her face round a fart from a small pool that suits the calm rules (smirks, a small smile, a blank
//     innocent look, closed eyes, relief; never a laugh), never the same twice running.
// (2) Business.life: a small action on seeded irregular timing for anyone, valid for what their body is at that moment
//     (tools/prankGuard.ts bodyAt: riding his face, seated, standing, kneeling, lying; nothing inside a box, no hand at
//     a face inside a head box): a rider shifts her weight or leans to a side (a few degrees of seat roll: never
//     forward, her long hair hangs through an arched back), glances down, looks round, touches her hair, checks her
//     nails; a bystander crosses her arms, shifts her stance, looks about, scratches, stretches; a lying man scratches
//     or turns his head. Never over a block the film put on that row, never while she farts, never the same action
//     twice running. Bystanders get one every 8–15 s by default.
// (3) Business.watch: a bystander's answer to somebody else's fart, drawn, not `n % 2`.
// The schedule runs at LongFilm.finish once the pacing fills are in (every fart is known then).
import { attachmentAt } from '../../src/animation/reactions/enclosure.ts';
import type { ReactionId } from '../../src/animation/reactions/pool.ts';
import type { TimelineLayer } from '../../src/animation/timeline/model.ts';
import type { CharacterEntity, ExpressionId } from '../../src/document/types.ts';
import { blockMisfit, bodyAt } from '../prankGuard.ts';
import { lookup } from '../templateBuilder.ts';
import { type Beat, type FartLook, heavy, type LongFilm } from './kit.ts';
import { fartTimes } from './pacing.ts';
import { irregularTimes, overlaps, Picker, type Rng, rng, ShuffleBag } from './variety.ts';

type Where = 'rider' | 'sit' | 'stand' | 'kneel' | 'lie';
type Sex = 'female' | 'male';
interface Action {
  name: string;
  where: readonly Where[];
  sex?: Sex;
  /** Uses the hands or arms (off while they hold something), brings a hand to the face or turns the head (not in a head box). */
  hands?: boolean;
  head?: boolean;
  layer: TimelineLayer | 'seat';
  clips?: readonly string[];
  /** Block length (s); absent: the clip's own. */
  length?: readonly [number, number];
  weight?: number;
  speed?: number;
}

const UPRIGHT: readonly Where[] = ['sit', 'stand', 'kneel'];
const ACTIONS: readonly Action[] = [
  { name: 'shift', where: ['rider'], layer: 'seat', length: [1.8, 2.6] },
  { name: 'lean', where: ['rider'], layer: 'seat', length: [2.6, 3.6] },
  { name: 'glanceDown', where: ['rider', 'sit', 'stand'], layer: 'head', clips: ['clip.nod'], speed: 0.55, weight: 0.7, head: true },
  { name: 'lookRound', where: ['rider', ...UPRIGHT], layer: 'head', clips: ['clip.react_look_around'], weight: 0.75, head: true },
  { name: 'lookAbout', where: ['rider', ...UPRIGHT], layer: 'head', clips: ['clip.idle_look_around'], length: [2.4, 3.4], weight: 0.8, head: true },
  { name: 'hair', where: ['rider', ...UPRIGHT], sex: 'female', layer: 'upper', clips: ['clip.idle_adjust_hair'], hands: true, head: true },
  { name: 'nails', where: ['rider', ...UPRIGHT], sex: 'female', layer: 'upper', clips: ['clip.idle_check_nails'], hands: true },
  { name: 'think', where: ['rider', 'sit', 'stand'], layer: 'upper', clips: ['clip.thinking'], length: [2.4, 3.2], hands: true, head: true },
  { name: 'armsCrossed', where: UPRIGHT, layer: 'upper', clips: ['clip.arms_crossed', 'clip.idle_cross_arms', 'clip.idle_cross_arms_chest', 'clip.idle_cross_arms_belly'], length: [3, 5], hands: true },
  { name: 'handsOnHips', where: ['stand'], sex: 'female', layer: 'upper', clips: ['clip.hands_on_hips'], length: [3, 4.5], hands: true },
  { name: 'pockets', where: ['stand'], sex: 'male', layer: 'upper', clips: ['clip.idle_hands_pockets'], length: [3, 5], hands: true },
  { name: 'scratch', where: UPRIGHT, layer: 'upper', clips: ['clip.idle_scratch_head'], hands: true, head: true },
  { name: 'rubNose', where: ['sit', 'stand'], sex: 'male', layer: 'upper', clips: ['clip.idle_rub_nose'], hands: true, head: true },
  { name: 'rubKnees', where: ['sit'], layer: 'upper', clips: ['clip.idle_sit_rub_knees'], hands: true },
  { name: 'stretch', where: ['stand'], layer: 'upper', clips: ['clip.stretch'], hands: true },
  { name: 'stance', where: ['stand'], layer: 'base', clips: ['clip.idle_breathing_b', 'clip.idle_breathing_c', 'clip.idle_breathing_d', 'clip.idle_breathing_e'], length: [4, 5.8] },
  { name: 'lieScratch', where: ['lie'], layer: 'upper', clips: ['clip.idle_lie_scratch'], hands: true },
  { name: 'lieTurnHead', where: ['lie'], layer: 'head', clips: ['clip.idle_lie_turn_head'], head: true },
  { name: 'face', where: ['rider', ...UPRIGHT, 'lie'], layer: 'face', length: [1.6, 2.8] },
];
/** Every action's name (the tests). */
export const ACTION_NAMES: readonly string[] = ACTIONS.map((a) => a.name);

/** Faces between the farts: [expression, amount]. Hers suit a smirk; his are a man waiting for the next one. */
const HER_FACES: ReadonlyArray<readonly [ExpressionId, number]> = [
  ['expr_smirk', 0.55], ['expr_smirk', 0.8], ['expr_smile', 0.35], ['expr_surprised', 0.22], ['expr_relief', 0.45], ['expr_eyes_closed', 0.7], ['expr_smirk', 0.95],
];
const HIS_FACES: ReadonlyArray<readonly [ExpressionId, number]> = [
  ['expr_hold_breath', 0.6], ['expr_sad', 0.4], ['expr_eyes_closed', 0.8], ['expr_surprised', 0.3], ['expr_embarrassed', 0.45], ['expr_scared', 0.35],
];
/** Her face before and after a light fart, and a heavy one (FartLook rows; null: a straight face). */
const BEFORE_LIGHT: ReadonlyArray<FartLook['before']> = [['expr_smirk', 0.8, 1.2], ['expr_smile', 0.35, 1.4], null, ['expr_eyes_closed', 0.6, 0.9], ['expr_surprised', 0.25, 1.1], ['expr_smirk', 0.55, 1.8]];
const BEFORE_HEAVY: ReadonlyArray<FartLook['before']> = [['expr_strain', 0.8, 1.2], ['expr_strain', 0.55, 1.7], ['expr_hold_breath', 0.75, 1.3], ['expr_eyes_closed', 0.8, 1.2]];
const AFTER_LIGHT: ReadonlyArray<FartLook['after']> = [['expr_smirk', 0.85, 2.2, 0.5], ['expr_relief', 0.6, 1.8, 0.4], ['expr_smile', 0.4, 2.0, 0.7], ['expr_smirk', 0.7, 2.6, 1.3], ['expr_surprised', 0.3, 1.3, 0.6], null];
const AFTER_HEAVY: ReadonlyArray<FartLook['after']> = [['expr_relief', 0.85, 2.2, 0.5], ['expr_relief', 0.6, 1.6, 0.3], ['expr_eyes_closed', 0.8, 1.8, 0.4], ['expr_smirk', 0.9, 2.4, 0.9]];
/** What an upright bystander does at a heavy one: pool reactions and the unused _b clips. */
const WATCH_HEAVY: ReadonlyArray<ReactionId | `clip.${string}`> = ['cover_nose', 'wave_face', 'lean_back', 'clip.react_cover_nose_b', 'clip.react_wave_face_b', 'clip.react_lean_back_b'];

export interface LifeOptions {
  /** Seconds between two actions (default 8–15: a bystander; a rider or the one playing wants about 4–7). */
  every?: readonly [number, number];
  /** Her hands are busy (a phone, a controller): nothing with the arms. */
  hands?: boolean;
  /** Only these actions (names of ACTION_NAMES). */
  only?: readonly string[];
}

export class Business {
  private readonly t: LongFilm;
  private readonly r: Rng;
  private readonly looks = new Map<string, Picker<number>>();
  private readonly bags = new Map<string, ShuffleBag<Action>>();
  private readonly faces = new Map<string, Picker<number>>();
  private readonly watchers: Picker<number>;
  private readonly used = new Map<string, number>();
  private queued = false;
  private readonly jobs: Array<{ c: CharacterEntity; from: number; to: number; o: LifeOptions }> = [];

  constructor(t: LongFilm, seed: number | string = t.slug) {
    this.t = t;
    this.r = rng(typeof seed === 'string' ? `${seed}/business` : seed);
    this.watchers = Picker.even(WATCH_HEAVY.map((_, i) => i), this.r.fork('watch'));
  }

  private pickOf(map: Map<string, Picker<number>>, key: string, n: number): number {
    let p = map.get(key);
    if (!p) map.set(key, (p = Picker.even(Array.from({ length: n }, (_, i) => i), this.r.fork(key))));
    return p.next();
  }

  /** Her face round the fart `b` (pass it to LongFilm.fartBeat): drawn per woman, never the same twice running. */
  look(c: CharacterEntity, b: Beat): FartLook {
    const [before, after] = heavy(b.kind) ? [BEFORE_HEAVY, AFTER_HEAVY] : [BEFORE_LIGHT, AFTER_LIGHT];
    return { before: before[this.pickOf(this.looks, `${c.id}/b/${before.length}`, before.length)]!, after: after[this.pickOf(this.looks, `${c.id}/a/${after.length}`, after.length)]! };
  }

  /** Small actions for `c` over [from, to] (placed when the film finishes). */
  life(c: CharacterEntity, from: number, to: number, o: LifeOptions = {}): void {
    this.jobs.push({ c, from, to, o });
    if (this.queued) return;
    this.queued = true;
    this.t.onFilled(() => {
      for (const j of this.jobs) this.schedule(j.c, j.from, j.to, j.o);
    });
  }

  /** What the body is at `at` (null: no business there: in a box, an unknown pose). */
  private where(c: CharacterEntity, at: number): { where: Where; headInside: boolean; ridden: boolean } | null {
    const doc = this.t.doc;
    const body = bodyAt(doc, c, at);
    if (body.enclosed === 'body' || body.family === 'box') return null;
    const on = attachmentAt(doc, c.id, at);
    const ridden = Object.values(doc.entities).some((e) => {
      const target = e.kind === 'character' && e.id !== c.id ? attachmentAt(doc, e.id, at)?.target : undefined;
      return target?.type === 'character' && target.id === c.id;
    });
    const where: Where | null = on?.target.type === 'character' && body.posture === 'sit' ? 'rider'
      : body.posture === 'sit' ? 'sit' : body.posture === 'stand' ? 'stand' : body.posture === 'kneel' ? 'kneel' : body.posture === 'lie_back' ? 'lie' : null;
    return where && { where, headInside: body.enclosed === 'head', ridden };
  }

  private rowFree(c: CharacterEntity, layer: TimelineLayer, from: number, to: number): boolean {
    return (this.t.doc.timeline.tracks[c.id]?.layers?.[layer] ?? []).every((b) => b.start >= to || b.start + b.length <= from);
  }

  /** Nothing changes her seat or moves her over [from, to]. */
  private settled(c: CharacterEntity, from: number, to: number): boolean {
    const tr = this.t.doc.timeline.tracks[c.id];
    return (tr?.attachKeys ?? []).every((k) => k.t < from || k.t > to) && (tr?.transformKeys ?? []).every((k) => k.t < from || k.t > to || k.t === 0);
  }

  private schedule(c: CharacterEntity, from: number, to: number, o: LifeOptions): void {
    const r = this.r.fork(`life/${c.id}/${from}`);
    const sex: Sex = c.source.sex === 'female' ? 'female' : 'male';
    // Never while she farts (her strain before it, the calm performance after it).
    const quiet = fartTimes(this.t.doc).filter((f) => f.who === c.id).map((f) => [f.t - 1.5, f.t + 1.6] as const);
    const [min, max] = o.every ?? [8, 15];
    let last = '';
    for (const at0 of irregularTimes(from + r.range(0.8, 2.5) - min * 0.5, to - 1.5, r, { min, max })) {
      const hit = quiet.find(([a, b]) => at0 > a - 0.2 && at0 < b);
      const at = Math.round((hit ? hit[1] + r.range(0.1, 0.5) : at0) * 100) / 100;
      const body = at >= from ? this.where(c, at) : null;
      if (!body) continue;
      // The room she has: to the end of the span or to her next fart.
      const room = Math.min(to, ...quiet.map(([q]) => q).filter((q) => q > at)) - at - 0.3;
      const least = (a: Action): number => (a.length ? a.length[0] : (lookup(a.clips?.[0] ?? '')?.clip?.duration ?? 2.4) / (a.speed ?? 1));
      const lengthOf = (a: Action, clip: string | undefined): number => {
        if (a.length) return Math.min(room, r.range(a.length[0], a.length[1]));
        return (lookup(clip ?? '')?.clip?.duration ?? 2.4) / (a.speed ?? 1);
      };
      const fits = (a: Action): boolean => {
        if (a.name === last || !a.where.includes(body.where) || (a.sex && a.sex !== sex) || (o.only && !o.only.includes(a.name))) return false;
        if ((a.hands && o.hands === false) || (a.head && body.headInside)) return false;
        // Under her his arms and head stay where they are; his face may still move.
        if (body.ridden && a.layer !== 'face') return false;
        if (least(a) > room) return false;
        const end = at + Math.min(room, a.length ? a.length[1] : least(a)) + 0.3;
        if (overlaps(quiet, at, end - 0.31) || !this.settled(c, at - 0.8, end + 0.5)) return false;
        if (a.layer === 'seat') return this.rowFree(c, 'base', at - 0.3, end);
        if (!this.rowFree(c, a.layer, at - 0.3, end)) return false;
        if (a.layer === 'base' && !this.rowFree(c, 'upper', at - 0.3, end)) return false;
        const layer = a.layer;
        if (layer === 'face' || layer === 'base') return true;
        return (a.clips ?? []).every((clipId) => blockMisfit(layer, { clipId }, bodyAt(this.t.doc, c, at + 0.3)) === null);
      };
      const key = `${c.id}/${body.where}`;
      let bag = this.bags.get(key);
      if (!bag) this.bags.set(key, (bag = new ShuffleBag(ACTIONS, r.fork(key))));
      let a: Action;
      try {
        a = bag.next(fits);
      } catch {
        continue;
      }
      const clip = a.clips ? r.pick(a.clips) : undefined;
      this.play(c, a, clip, at, lengthOf(a, clip), sex, r);
      last = a.name;
      this.used.set(a.name, (this.used.get(a.name) ?? 0) + 1);
    }
  }

  private face(c: CharacterEntity, at: number, length: number, sex: Sex): void {
    const pool = sex === 'female' ? HER_FACES : HIS_FACES;
    const [id, amount] = pool[this.pickOf(this.faces, `${c.id}/face`, pool.length)]!;
    this.t.expression(c, id, at, id === 'expr_eyes_closed' ? Math.min(length, 1) : length, amount);
  }

  private play(c: CharacterEntity, a: Action, clip: string | undefined, at: number, length: number, sex: Sex, r: Rng): void {
    const t = this.t;
    if (a.layer === 'face') return this.face(c, at, length, sex);
    if (a.layer === 'seat') {
      // A weight shift or a lean to one side: a few degrees of roll about her seat, eased in and out.
      const deg = (a.name === 'lean' ? r.range(3.2, 4.4) : r.range(1.8, 2.8)) * (r.chance(0.5) ? 1 : -1);
      const tilt = Math.round(deg * 10) / 10;
      const keys = t.doc.timeline.tracks[c.id]?.params?.['attachment.rotation.roll'] ?? [];
      if (!keys.length) t.keys(c.id, 'attachment.rotation.roll', [[0, 0]]);
      t.keys(c.id, 'attachment.rotation.roll', [[at, 0], [at + 0.6, tilt], [at + length - 0.7, tilt], [at + length, 0]], 'smooth');
    } else if (clip) {
      const held = a.length !== undefined;
      t.block(c, a.layer, clip, at, held ? length : undefined, {
        blendIn: a.layer === 'base' ? 0.5 : 0.35, blendOut: a.layer === 'base' ? 0.5 : 0.45, ...(held ? { loop: true } : {}),
        ...(a.weight ? { weight: a.weight } : {}), ...(a.speed ? { speed: a.speed } : {}),
        ...(a.name === 'lookAbout' ? { offset: Math.round(r.range(0, 4) * 10) / 10 } : {}),
      });
    }
    // Half of them come with a face.
    if (r.chance(0.5) && this.rowFree(c, 'face', at, at + 2)) this.face(c, at + r.range(0.1, 0.5), r.range(1.4, 2.2), sex);
  }

  /**
   * A bystander's answer to somebody else's fart `b`: at a heavy one an upright one covers, waves or leans back (the
   * pool reactions and the _b clips, drawn), a silent one is noticed late, a light one gets a face or nothing.
   */
  watch(c: CharacterEntity, b: Beat): void {
    const t = this.t;
    const r = this.r;
    const sex: Sex = c.source.sex === 'female' ? 'female' : 'male';
    const body = this.where(c, b.t + 1.8);
    const upright = body && body.where !== 'lie' && body.where !== 'rider' && !body.headInside;
    if (heavy(b.kind) && upright) {
      const at = b.t + r.range(1.5, 2.3);
      const what = WATCH_HEAVY[this.watchers.next((i) => blockMisfitFree(WATCH_HEAVY[i]!, c, t, at))]!;
      if (what.startsWith('clip.')) {
        t.block(c, 'upper', what, at, undefined, { blendIn: 0.3, blendOut: 0.4 });
        t.block(c, 'head', what, at, undefined, { blendIn: 0.3, blendOut: 0.4 });
        t.expression(c, 'expr_disgusted', at, 1.8, 0.75);
      } else t.reaction(c, what as ReactionId, at);
      if (sex === 'female') t.expression(c, 'expr_smirk', at + r.range(2.6, 3.2), 1.8, 0.7);
    } else if (b.kind === 'silent') {
      const at = b.t + r.range(2.4, 3.1);
      t.expression(c, 'expr_surprised', at, 1.2, 0.55);
      this.face(c, at + 1.2, 1.8, sex);
    } else if (r.chance(0.75)) this.face(c, b.t + r.range(0.6, 1.4), r.range(1.6, 2.4), sex);
  }

  /** How often each action came. */
  report(): Record<string, number> {
    return Object.fromEntries(this.used);
  }
}

/** True when an upright reaction (a pool id or a clip) suits `c`'s body at `at`. */
function blockMisfitFree(what: string, c: CharacterEntity, t: LongFilm, at: number): boolean {
  if (!what.startsWith('clip.')) return true;
  return blockMisfit('upper', { clipId: what }, bodyAt(t.doc, c, at)) === null;
}
