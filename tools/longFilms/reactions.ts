// Follow-up #62 (asked for in chat: "repetitive and unnatural"): his answers to a fart. LongFilm.take has five answers
// with one fixed recipe each (the films not yet converted keep it); here every answer (none, sniff, enjoy, gag,
// protest, tap out) has several realisations with their own expressions, timing, length, intensity, head and hand
// clips, drawn from a seeded shuffle bag per man and answer (never the same one twice running) and valid for his
// posture: lying on his back (under a rider or free), lying with his head in a prank box, sitting, standing. Sniffing
// stays the most common answer (Reactions.answer), and every realisation of none / sniff / enjoy sniffs.
// What each posture may do (tools/prankGuard.ts, src/animation/reactions/pool.ts): a lying body keeps its trunk and
// arms (the lying moves, the lie_* arm reactions, the neck-only smell bodies; no hand at the face, no head turn inside
// a box or under her); an upright body plays the standing-authored reaction clips, their unused _b variants included.
//
//   const acts = new Reactions(t);
//   const b = { t: 42, who: 0, kind: 'wet', take: acts.answer(), laugh: 'none' } satisfies Beat;
//   acts.react(man, b, t.fartBeat(her, b), { posture: 'lying', rider: her });         // returns the realisation's name
//   acts.react(man, b, event, { posture: 'sitting' }, 'tapout');                       // an answer outside Take
import type { SceneEvent } from '../../src/animation/timeline/model.ts';
import type { PoseFamily } from '../../src/animation/fartPerformance/styles.ts';
import type { ReactionId } from '../../src/animation/reactions/pool.ts';
import type { SmellBodyKind } from '../../src/animation/reactions/sniff.ts';
import type { VoiceKind } from '../../src/audio/library/catalog.ts';
import type { CharacterEntity, ExpressionId } from '../../src/document/types.ts';
import { type Beat, heavy, LongFilm, type Take } from './kit.ts';
import { Picker, type Rng, rng, ShuffleBag } from './variety.ts';

export type Answer = Take | 'tapout';
export type ManPosture = 'lying' | 'headbox' | 'sitting' | 'standing';
export interface ReactContext {
  posture: ManPosture;
  /** The woman on his face (lying): she lifts a little when his head comes up. */
  rider?: CharacterEntity | null;
  /** Her seat height while she is on him (default: the film's riderY now). */
  riderY?: number;
}

/** One realisation's tools: times are seconds after `at` (when the fart reaches him). */
interface Act {
  man: CharacterEntity;
  b: Beat;
  event: SceneEvent;
  ctx: ReactContext;
  at: number;
  r: Rng;
  big: boolean;
  face(id: ExpressionId, dt: number, length: number, amount: number): void;
  say(kind: VoiceKind, dt: number, volume: number): void;
  /** A smell body (additive); lying under her, she lifts with his head. */
  body(kind: SmellBodyKind, dt: number, scale: number, length: number): void;
  /** Lying: the legs (Base). */
  legs(move: 'bicycle' | 'squirm', dt: number, length: number): void;
  /** A pool reaction (lying: the arm ones; upright: the standing ones). */
  pool(id: ReactionId, dt: number): void;
  /** Upright: an Upper and Head clip (the _b variants). */
  clip(clipId: string, dt: number): void;
  /** A Head row clip (a head shake, a nod, a look round; lying free: the head turn). */
  head(clipId: string, dt: number, length?: number, weight?: number): void;
}
interface Realisation { name: string; fits: (c: ReactContext) => boolean; run: (a: Act) => void }

const lying = (c: ReactContext): boolean => c.posture === 'lying' || c.posture === 'headbox';
const upright = (c: ReactContext): boolean => !lying(c);
const freeHead = (c: ReactContext): boolean => c.posture === 'lying' && !c.rider;
const any = (): boolean => true;

const REALISATIONS: Record<Answer, readonly Realisation[]> = {
  none: [
    { name: 'none.quiet', fits: any, run: (a) => { a.face('expr_sniff', 0.3, 2.2, 0.7); a.say('sniff', 1.0, 0.5); } },
    { name: 'none.eyesClosed', fits: any, run: (a) => { a.face('expr_eyes_closed', 0.1, 1.9, 0.6); a.face('expr_sniff', 1.7, 1.7, 0.6); a.say('sniff', 2.2, 0.45); } },
    { name: 'none.holdBreath', fits: any, run: (a) => { a.face('expr_hold_breath', 0, 2.3, 0.8); a.face('expr_sniff', 2.1, 1.5, 0.75); a.say('sniff', 2.6, 0.55); } },
    { name: 'none.notice', fits: any, run: (a) => { a.body('notice', 0.2, 0.7, 1.8); a.face('expr_sniff', 0.4, 1.9, 0.6); a.say('sniff', 0.9, 0.45); } },
    { name: 'none.rubNose', fits: upright, run: (a) => { a.clip('clip.idle_rub_nose', 0.5); a.face('expr_sniff', 0.3, 2.0, 0.65); a.say('sniff', 0.7, 0.45); } },
    { name: 'none.lookRound', fits: (c) => upright(c) || freeHead(c), run: (a) => { a.head(lying(a.ctx) ? 'clip.idle_lie_turn_head' : 'clip.react_look_around', 0.4, undefined, 0.8); a.face('expr_sniff', 1.2, 1.8, 0.6); a.say('sniff', 1.7, 0.4); } },
  ],
  sniff: [
    { name: 'sniff.deep', fits: any, run: (a) => { a.body('sniff', 0.3, 1.3, 2.9); a.face('expr_sniff', 0.3, 2.6, 0.9); a.say('sniff', 1.15, 0.8); a.face('expr_disgusted', 3.1, 1.8, 0.8); } },
    { name: 'sniff.twice', fits: any, run: (a) => { a.body('sniff', 0.2, 1.0, 2.4); a.say('sniff', 1.05, 0.7); a.body('notice', 2.7, 0.9, 1.8); a.say('sniff', 3.3, 0.6); a.face('expr_sniff', 0.2, 4.3, 0.85); } },
    { name: 'sniff.long', fits: any, run: (a) => { a.body('sniff', 0.4, 1.2, 3.6); a.face('expr_sniff', 0.4, 3.4, 0.95); a.say('sniff', 1.4, 0.8); a.say('sniff', 2.6, 0.55); a.face('expr_surprised', 3.7, 1.1, 0.5); } },
    { name: 'sniff.thenHold', fits: any, run: (a) => { a.body('sniff', 0.2, 1.1, 2.6); a.face('expr_sniff', 0.2, 2.4, 0.85); a.say('sniff', 1.05, 0.75); a.face('expr_hold_breath', 2.6, 2.0, 0.85); a.say('gasp', 4.3, 0.5); } },
    { name: 'sniff.wince', fits: any, run: (a) => { a.body('sniff', 0.5, 1.25, 2.9); a.face('expr_sniff', 0.5, 2.2, 0.9); a.say('sniff', 1.35, 0.8); a.face('expr_stink_shut', 2.7, 1.7, 0.8); a.say('disgust', 3.1, 0.4); } },
    { name: 'sniff.shy', fits: any, run: (a) => { a.face('expr_embarrassed', 0, 1.2, 0.5); a.body('sniff', 0.9, 0.9, 2.5); a.face('expr_sniff', 1.0, 2.3, 0.8); a.say('sniff', 1.8, 0.6); } },
    { name: 'sniff.lookRound', fits: upright, run: (a) => { a.body('notice', 0.2, 1.0, 1.8); a.head('clip.react_look_around', 1.6, undefined, 0.8); a.face('expr_sniff', 0.3, 3.4, 0.8); a.say('sniff', 0.8, 0.7); a.say('sniff', 2.6, 0.5); } },
  ],
  enjoy: [
    { name: 'enjoy.mmm', fits: any, run: (a) => { a.body('sniff', 0.3, 1.3, 2.9); a.face('expr_sniff', 0.3, 2.6, 0.9); a.say('sniff', 1.15, 0.8); a.face('expr_relief', 3.1, 1.8, 0.8); a.say('mmm', 3.3, 0.7); } },
    { name: 'enjoy.eyesClosed', fits: any, run: (a) => { a.body('sniff', 0.2, 1.2, 3.2); a.face('expr_sniff', 0.2, 2.0, 0.85); a.say('sniff', 1.05, 0.75); a.face('expr_eyes_closed', 2.0, 2.6, 0.8); a.say('mmm', 2.5, 0.6); a.say('sigh', 4.3, 0.45); } },
    { name: 'enjoy.again', fits: any, run: (a) => { a.body('sniff', 0.2, 1.3, 2.6); a.say('sniff', 1.05, 0.8); a.face('expr_sniff', 0.2, 2.3, 0.9); a.face('expr_relief', 2.4, 1.2, 0.7); a.body('sniff', 3.1, 1.1, 2.4); a.say('sniff', 3.95, 0.7); a.face('expr_sniff', 3.3, 2.0, 0.85); a.say('hmm', 5.3, 0.6); } },
    { name: 'enjoy.smile', fits: any, run: (a) => { a.body('sniff', 0.4, 1.0, 2.6); a.face('expr_sniff', 0.4, 2.2, 0.8); a.say('sniff', 1.25, 0.7); a.face('expr_smile', 2.6, 2.2, 0.5); a.say('mmm', 2.9, 0.6); } },
    { name: 'enjoy.nod', fits: upright, run: (a) => { a.body('sniff', 0.3, 1.2, 2.9); a.face('expr_sniff', 0.3, 2.4, 0.85); a.say('sniff', 1.15, 0.75); a.head('clip.nod', 3.0); a.face('expr_smile', 2.9, 1.8, 0.45); a.say('mmm', 3.1, 0.65); } },
  ],
  gag: [
    { name: 'gag.squirm', fits: lying, run: (a) => { a.face('expr_stink_shut', 0, 3.2, 1); a.say(a.big ? 'cough' : 'gag', 0.8, 0.6); a.legs(a.big ? 'bicycle' : 'squirm', 0.4, 2.4); } },
    { name: 'gag.kick', fits: lying, run: (a) => { a.face('expr_stink_shut', 0.1, 2.6, 0.95); a.say('cough', 0.6, 0.6); a.legs('bicycle', 0.9, 2.0); } },
    { name: 'gag.retch', fits: any, run: (a) => { a.body('gag', 0.2, 0.9, 2.0); a.face('expr_stink_shut', 0, 2.5, 1); a.say('gag', 0.4, 0.65); a.say('cough', 2.1, 0.5); a.face('expr_disgusted', 2.4, 1.4, 0.7); } },
    { name: 'gag.late', fits: lying, run: (a) => { a.face('expr_hold_breath', 0, 1.5, 0.9); a.face('expr_stink_shut', 1.4, 2.3, 1); a.say('gag', 1.6, 0.6); a.legs('squirm', 1.5, 1.9); } },
    { name: 'gag.drum', fits: lying, run: (a) => { a.face('expr_disgusted', 0, 1.2, 0.9); a.face('expr_stink_shut', 1.0, 2.2, 0.9); a.say('cough', 0.7, 0.6); a.say('cough', 2.2, 0.45); a.pool('lie_drum_floor', 1.0); } },
    { name: 'gag.headCough', fits: (c) => c.posture === 'headbox' || freeHead(c), run: (a) => { a.face('expr_stink_shut', 0, 2.8, 1); a.say('cough', 0.8, 0.6); a.pool('cough', 0.6); a.legs('squirm', 1.2, 1.6); } },
    { name: 'gag.cough', fits: upright, run: (a) => { a.pool(a.big ? 'cough' : 'gag', 0.3); a.face('expr_stink_shut', 0, 2.8, 1); a.say(a.big ? 'cough' : 'gag', 0.7, 0.6); } },
    { name: 'gag.coughB', fits: upright, run: (a) => { a.clip('clip.react_cough_b', 0.4); a.face('expr_stink_shut', 0.1, 2.9, 0.95); a.say('gag', 0.6, 0.6); a.say('cough', 2.0, 0.5); } },
    { name: 'gag.cover', fits: upright, run: (a) => { a.body('gag', 0.1, 0.8, 1.6); a.clip('clip.react_cover_nose_b', 1.3); a.face('expr_stink_shut', 0, 3.6, 1); a.say('gag', 0.4, 0.6); } },
  ],
  protest: [
    { name: 'protest.kick', fits: lying, run: (a) => { a.face('expr_disgusted', 0, 2.6, 0.95); a.say('disgust', 0.6, 0.6); a.legs('bicycle', 0.3, 2.2); } },
    { name: 'protest.drum', fits: lying, run: (a) => { a.face('expr_disgusted', 0, 2.6, 0.95); a.say('disgust', 0.6, 0.6); a.pool('lie_drum_floor', 0.4); } },
    { name: 'protest.fist', fits: lying, run: (a) => { a.face('expr_angry', 0.1, 2.5, 0.85); a.say('disgust', 0.8, 0.6); a.pool('lie_fist_shake', 0.5); } },
    { name: 'protest.squirm', fits: lying, run: (a) => { a.face('expr_angry', 0, 2.3, 0.8); a.say('disgust', 0.5, 0.55); a.legs('squirm', 0.2, 2.8); a.say('sigh', 3.2, 0.45); } },
    { name: 'protest.scared', fits: lying, run: (a) => { a.face('expr_scared', 0, 1.7, 0.8); a.say('gasp', 0.2, 0.55); a.legs('bicycle', 0.5, 1.6); a.face('expr_disgusted', 1.6, 1.8, 0.85); a.say('disgust', 1.9, 0.55); } },
    { name: 'protest.turnAway', fits: freeHead, run: (a) => { a.head('clip.idle_lie_turn_head', 0.2); a.face('expr_disgusted', 0, 3.0, 0.9); a.say('disgust', 0.7, 0.6); } },
    { name: 'protest.wave', fits: upright, run: (a) => { a.pool('wave_face', 0.3); a.say('disgust', 0.7, 0.6); } },
    { name: 'protest.waveB', fits: upright, run: (a) => { a.clip('clip.react_wave_face_b', 0.4); a.face('expr_disgusted', 0, 3.0, 0.9); a.say('disgust', 0.9, 0.55); } },
    { name: 'protest.leanBack', fits: upright, run: (a) => { a.clip(a.r.chance(0.5) ? 'clip.react_lean_back' : 'clip.react_lean_back_b', 0.2); a.face('expr_disgusted', 0, 2.7, 1); a.say('disgust', 0.5, 0.6); } },
    { name: 'protest.shakeNo', fits: upright, run: (a) => { a.body('wrinkle', 0, 0.9, 2.2); a.head('clip.shake_no', 0.5, 2.3); a.face('expr_disgusted', 0, 2.9, 0.9); a.say('disgust', 0.8, 0.6); } },
    { name: 'protest.coverNose', fits: upright, run: (a) => { a.pool('cover_nose', 0.3); a.say('disgust', 1.0, 0.5); a.face('expr_angry', 3.1, 1.4, 0.6); } },
  ],
  tapout: [
    { name: 'tapout.slap', fits: lying, run: (a) => { a.face('expr_stink_shut', 0, 3.2, 1); a.pool('lie_tap_out', 0.6); a.say('cough', 0.9, 0.6); } },
    { name: 'tapout.kickSlap', fits: lying, run: (a) => { a.face('expr_scared', 0, 1.4, 0.8); a.legs('bicycle', 0.2, 1.4); a.pool('lie_tap_out', 1.7); a.face('expr_stink_shut', 1.3, 2.8, 1); a.say('gag', 1.5, 0.6); } },
    { name: 'tapout.limp', fits: lying, run: (a) => { a.pool('lie_tap_out', 0.4); a.face('expr_disgusted', 0, 2.2, 0.9); a.say('cough', 0.7, 0.55); a.face('expr_eyes_closed', 2.6, 2.6, 0.9); a.say('sigh', 3.0, 0.5); } },
    { name: 'tapout.woozy', fits: upright, run: (a) => { a.clip('clip.react_lean_back', 0.2); a.face('expr_stink_shut', 0, 2.4, 1); a.say('cough', 0.6, 0.6); a.body('daze', 2.6, 0.9, 3.0); a.face('expr_eyes_closed', 2.7, 2.6, 0.8); a.say('sigh', 3.4, 0.5); } },
    { name: 'tapout.fanned', fits: upright, run: (a) => { a.pool('wave_face', 0.2); a.say('cough', 0.6, 0.6); a.clip('clip.react_cough_b', 2.9); a.face('expr_eyes_closed', 5.2, 1.6, 0.8); a.say('sigh', 5.4, 0.5); } },
    { name: 'tapout.noMore', fits: upright, run: (a) => { a.head('clip.shake_no', 0.3, 2.5); a.clip('clip.react_cover_nose', 1.6); a.face('expr_disgusted', 0, 4.2, 1); a.say('gag', 0.5, 0.6); a.say('disgust', 2.4, 0.55); } },
  ],
};
export const ANSWERS: readonly Answer[] = ['none', 'sniff', 'enjoy', 'gag', 'protest', 'tapout'];
/** The realisations of an answer that suit a posture, by name (the tests, a film's stats). */
export const realisationsFor = (answer: Answer, ctx: ReactContext): string[] => REALISATIONS[answer].filter((x) => x.fits(ctx)).map((x) => x.name);

/** The answers and how often each comes (sniffing first: none, sniff and enjoy all sniff). */
export const ANSWER_WEIGHTS: ReadonlyArray<readonly [Take, number]> = [['sniff', 5], ['enjoy', 2.5], ['none', 2], ['gag', 2.5], ['protest', 2]];
/** What he does while she strains, now and then (before the fart). */
const DREAD: ReadonlyArray<readonly [ExpressionId, number]> = [['expr_hold_breath', 0.7], ['expr_scared', 0.5], ['expr_eyes_closed', 0.7], ['expr_surprised', 0.4]];
const FAMILY: Record<ManPosture, PoseFamily> = { lying: 'lie_back', headbox: 'lie_back', sitting: 'sit', standing: 'stand' };
/** How far up his head comes in each lying smell body at scale 1 (m of rider lift: the sniff is the measured 0.06 at 1.3). */
const LIFT: Partial<Record<SmellBodyKind, number>> = { sniff: 0.046, gag: 0.04, notice: 0.012, hold: 0.012 };

export class Reactions {
  private readonly t: LongFilm;
  private readonly r: Rng;
  private readonly bags = new Map<string, ShuffleBag<Realisation>>();
  private readonly answers: Picker<Take>;
  private readonly dread: Picker<number>;
  private readonly used = new Map<string, number>();
  private readonly lifts = new Map<string, { up: number; hold: number; down: number; top: number }>();

  constructor(t: LongFilm, seed: number | string = t.slug) {
    this.t = t;
    this.r = rng(typeof seed === 'string' ? `${seed}/reactions` : seed);
    this.answers = new Picker(ANSWER_WEIGHTS, this.r.fork('answers'));
    this.dread = Picker.even(DREAD.map((_, i) => i), this.r.fork('dread'));
  }

  /** The next answer: weighted, sniffing the most common, never the same twice running (`ok` narrows it). */
  answer(ok?: (take: Take) => boolean): Take {
    return this.answers.next(ok);
  }

  /** His answer to the fart `b` (`answer`: instead of b.take, e.g. 'tapout'). Returns the realisation's name. */
  react(man: CharacterEntity, b: Beat, event: SceneEvent, ctx: ReactContext, answer: Answer = b.take): string {
    const key = `${man.id}/${answer}/${ctx.posture}/${ctx.rider ? 'r' : ''}`;
    let bag = this.bags.get(key);
    if (!bag) {
      const fit = REALISATIONS[answer].filter((x) => x.fits(ctx));
      if (!fit.length) throw new Error(`${this.t.slug}: no ${answer} answer for a ${ctx.posture} man`);
      bag = new ShuffleBag(fit, this.r.fork(key));
      this.bags.set(key, bag);
    }
    const real = bag.next();
    const t = this.t;
    const r = this.r;
    // The fart reaches him (a silent one late); each answer starts a little differently.
    const at = b.t + LongFilm.reach(b) - 1.1 + r.range(-0.1, 0.35);
    const riderY = ctx.riderY ?? t.riderY;
    const k = r.range(0.9, 1.08);
    const act: Act = {
      man, b, event, ctx, at, r, big: heavy(b.kind),
      face: (id, dt, length, amount) => void t.expression(man, id, at + dt, length * k, Math.min(1, amount * r.range(0.9, 1.08))),
      say: (kind, dt, volume) => void t.voice(man, kind, at + dt, volume),
      body: (kind, dt, scale, length) => {
        const s = Math.min(1.5, scale * r.range(0.92, 1.06));
        const start = at + dt;
        const lift = (LIFT[kind] ?? 0) * s;
        if (ctx.rider && lift > 0.008) this.lift(ctx.rider, start, start + length, lift, riderY);
        t.smellBody(man, kind, start, event, { family: FAMILY[ctx.posture], scale: s, length });
      },
      legs: (move, dt, length) => void (lying(ctx) ? t.lyingMove(man, move, at + dt, length * k) : undefined),
      pool: (id, dt) => void t.reaction(man, id, at + dt),
      clip: (clipId, dt) => {
        t.block(man, 'upper', clipId, at + dt, undefined, { blendIn: 0.3, blendOut: 0.4 });
        t.block(man, 'head', clipId, at + dt, undefined, { blendIn: 0.3, blendOut: 0.4 });
      },
      head: (clipId, dt, length, weight) => void t.block(man, 'head', clipId, at + dt, length, { blendIn: 0.35, blendOut: 0.45, ...(weight ? { weight } : {}), ...(length ? { loop: true } : {}) }),
    };
    // Now and then he sees it coming while she strains.
    if (answer !== 'none' && r.chance(0.3)) {
      const [id, amount] = DREAD[this.dread.next()]!;
      t.expression(man, id, b.t - r.range(1.2, 1.5), 1.1, amount);
    }
    real.run(act);
    this.used.set(real.name, (this.used.get(real.name) ?? 0) + 1);
    return real.name;
  }

  /**
   * She lifts `amount` m off her seat height `base` while his head is up over [from, to]. A lift that starts before the
   * last one has come down joins it (she stays up, at the higher of the two), so the keys never cross.
   */
  private lift(rider: CharacterEntity, from: number, to: number, amount: number, base: number): void {
    const at = (v: number): number => Math.round(v * 10000) / 10000;
    const last = this.lifts.get(rider.id);
    if (last && from - 0.6 < last.down + 0.05 && from > last.up) {
      const keys = this.t.doc.timeline.tracks[rider.id]?.params?.['attachment.offset.y'] ?? [];
      for (let i = keys.length - 1; i >= 0; i--) if (keys[i]!.t === last.hold || keys[i]!.t === last.down) keys.splice(i, 1);
      const top = Math.max(last.top, base + amount);
      const next = { up: last.up, hold: at(Math.max(to + 0.1, last.hold)), down: at(Math.max(to + 0.6, last.down)), top };
      this.t.keys(rider.id, 'attachment.offset.y', [[at(Math.max(from - 0.1, last.up + 0.05)), top], [next.hold, top], [next.down, base]], 'smooth');
      this.lifts.set(rider.id, next);
      return;
    }
    const next = { up: at(from - 0.1), hold: at(to + 0.1), down: at(to + 0.6), top: base + amount };
    this.t.keys(rider.id, 'attachment.offset.y', [[at(from - 0.6), base], [next.up, next.top], [next.hold, next.top], [next.down, base]], 'smooth');
    this.lifts.set(rider.id, next);
  }

  /** How often each realisation came. */
  report(): Record<string, number> {
    return Object.fromEntries(this.used);
  }
}
