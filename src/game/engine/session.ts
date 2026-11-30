// A session on the lean runtime (docs/GAME_PLAN.md §5, §7; GAME_BATCHES E1 step 5): the studio runtime's SessionRun
// rules unchanged (core/bar.ts zones, cursor, speed-up, runs of 2 to 3; core/stink.ts meter, recovery after 8 s, the
// faint at 100; core/session.ts record, answers and result), played on the baked beat library (game-pack anims
// session-<body>): between farts the stage's idle loop, each bar hit the beat of his answer (her fart, his sniff first,
// his reaction by meter, the films' cuts), a run's follow-up a quick extra fart, the tap-out beat ending in the faint
// (the freeze-frame with PASSED OUT, her smirk), then the result card. Floor face-sit, one girl (E1).
// W6: between beats she may ask whether her underwear comes off (bareQuestion.ts; docs/GAME_FEEDBACK.md 7): the bar
// waits in phase 'ask'; "Take them off" makes her Bare for the rest of the session (her Bare parts under a dip to black,
// the set's Bare camera coverage; POV stays on V).
// W5: the request's own position (its library, its stink strength and build-up); a faint the build-up brings between
// beats ends it as a predicted one; the floor's "Want me on all fours?" (foursQuestion.ts) switches to all fours.
import type { AnimationClip } from 'three';
import { affordable, cursorAt, kindFor, MAX_RUN, outOfGas, periodFor, RUN_WINDOW, startsRun, zoneAt, zonesFor } from '../core/bar.ts';
import type { FartGirlId, PositionId, SessionChange, SessionHooks, SessionRequest } from '../core/contracts.ts';
import { withSignature } from '../core/director/people.ts';
import { povAllowed } from '../core/dress.ts';
import { POSITION_STINK } from '../core/positions.ts';
import { rand, type Rand } from '../core/random.ts';
import { BEAT_OF } from '../core/reaction.ts';
import { type Answer, answerFor, applySession, cancelSession, emptyRecord, recordFart, type SessionRecord, type SessionResult } from '../core/session.ts';
import { addFart, FAINT_AT, fainted, freshMeter, HITS, type HitZone, type MeterState, RECOVER_AFTER, sessionGain, stinkOf, tickMeter } from '../core/stink.ts';
import { FOODS } from '../data/foods.ts';
import { AutoBar } from '../world/autoBar.ts';
import { SessionModes } from '../world/sessionModes.ts';
import { input } from '../world/input.ts';
import { playSettings, trained } from '../world/playSettings.ts';
import { type BarPhase, useSessionUi } from '../world/sessionUi.ts';
import { game } from '../world/store.ts';
import type { ClipMeta } from './assets.ts';
import { BareQuestion, goBare } from './bareQuestion.ts';
import { BREAK_SECONDS, EscalationAsk } from './sessionAsk.ts';
import { type ClipSet, clipOf } from './clips.ts';
import type { FoursQuestion } from './foursQuestion.ts';
import type { ScenePart, ScenePlayer } from './scenePlayer.ts';
import { RIDER_KEYS, TOGETHER_SHARE } from './together.ts';
import { hasIntro, SessionIntro } from './sessionIntro.ts';

const SETUP = 2.6;
/** A beat plays this long after the press before the next bar (its reaction runs on under the bar). */
const BEAT_PLAYS = 4.6;
const RUN_GAP = 0.95;
const BREAK_DRAIN = 2.5;
/** The faint: freeze this long after the faint cut, hold PASSED OUT, then her smirk and the card. */
const FREEZE_AFTER_CUT = 1.0;
/** A faint with no tap-out beat on air joins the tap-out beat this long before its faint cut. */
const FAINT_LEAD = 0.4;
const FREEZE_HOLD = 2.6;

/** E2A: farts a girl gives before the next takes her turn (two girls taking turns), and the swap's break (s). */
const TURN_FARTS = 2;
/** E3A: the least gas a girl brings to a rated round (two acts of hers are judged whatever she ate). */
const RATE_GAS = 36;
/** E3A: the most a rated round brings his meter to. */
const RATE_METER = 97;
const TURN_BREAK = 2.2;

interface Pending { reachAt: number; stink: number }

export class LeanSessionRun {
  private readonly r: Rand;
  private meter: MeterState;
  private rec: SessionRecord = emptyRecord();
  private phase: BarPhase = 'setup';
  private phaseT = 0;
  private aimT = 0;
  private run = 1;
  private clock = 0;
  private lastFartAt = -10;
  private pending: Pending[] = [];
  private faintPredicted = false;
  private faintBeat = false;
  private frozen = 0;
  private smirked = false;
  private breakLeft = 0;
  private uiT = 0;
  private readonly auto = new AutoBar();
  private girl: { id: FartGirlId; gas: number; used: number };
  /** E2A: the girls taking turns on him (one: no turns), their gas, and the current turn's farts. */
  private readonly turns: Array<{ id: FartGirlId; gas: number; used: number }>;
  private turnFarts = 0;
  /** Presses that gave something. */
  private presses = 0;
  /** E3A: farts a girl gives before the next one's turn ("Take turns? One each": one). */
  private turnEvery = TURN_FARTS;
  /** All of them on him at once (engine/together.ts): who, in the order of the set's parts; null: one at a time. */
  private riders: FartGirlId[] | null = null;
  /** Going bare with several on him: the others' outfits (the world's). */
  onBare: (() => Promise<void>) | null = null;
  /** E3A: the escalation questions (sessionAsk.ts), and the world's part of an answer (flow.ts: a position, a room, a join). */
  private readonly escalation: EscalationAsk;
  onChange: ((change: SessionChange) => Promise<void>) | null = null;
  /** E3A: every position it played in (the story counts each). */
  readonly positions = new Set<PositionId>();
  /** E2A: the next girl takes her turn (the world swaps the rider under a dip); set by the flow for two girls. */
  onTurn: ((id: FartGirlId) => void) | null = null;
  private setupPart: ScenePart;
  /** Going bare (W6): the question's state and whether she is Bare now. */
  private readonly bareQ: BareQuestion;
  private beatAt = -10;
  /** The beat that held the best fart so far (the card's replay plays it again). */
  private bestBeat: { part: ScenePart; kind: string; answer: Answer } | null = null;
  /** The cut scene of a position it goes on to (all fours), and whether his eyes were on air before it. */
  private intro: SessionIntro | null = null;
  private povBefore = false;
  /** W5: the position playing now (the request's; all fours after her question in the floor session). */
  private position: PositionId;
  /** W5: her "Want me on all fours?" in the floor session, or null. */
  private readonly fours: FoursQuestion | null;
  onDone: ((result: SessionResult) => void) | null = null;
  /** E2B: what the session is for (world/sessionModes.ts, pure, the studio runtime's): the faint, a rated round, a guess. */
  readonly modes: SessionModes;

  /** `canBare`: her Bare outfit and the set's Bare coverage are baked (she may ask); `fours` (W5): the floor's question. */
  constructor(private readonly player: ScenePlayer, private set: ClipSet, readonly req: SessionRequest, readonly hooks: SessionHooks, seed: number, o: { canBare?: boolean; fours?: FoursQuestion | null; canChange?: (c: SessionChange) => boolean } = {}) {
    const save = game.get().save!;
    this.r = rand(seed);
    this.meter = freshMeter(save.meter);
    const id = req.girls[0] ?? 'sophie';
    this.modes = new SessionModes(req);
    // A rated round: every girl has enough for her acts (core/requests/farts.ts draws them the same).
    const least = this.modes.mode === 'rate' ? RATE_GAS : 0;
    this.turns = (req.girls.length ? req.girls : [id]).map((g) => ({ id: g, gas: Math.max(least, save.girls[g].gas), used: 0 }));
    this.girl = this.turns[0]!;
    this.bareQ = new BareQuestion(save.dress === 'bare', o.canBare ?? false, id);
    this.position = req.position;
    this.fours = o.fours ?? null;
    this.setupPart = this.part('setup');
    this.positions.add(req.position);
    this.escalation = new EscalationAsk(hooks, (c) => o.canChange?.(c) ?? false);
  }

  /** A part of the set (with Bare, the camera of the set's Bare coverage when it has its own). */
  private part(name: string): ScenePart {
    const s = this.set;
    const bareCam = this.bareQ.bare && s.clips.has(`bare.${name}/camera`);
    const extras: Record<string, AnimationClip> = {};
    this.riders?.forEach((_, i) => {
      const clip = i > 0 ? s.clips.get(`${name}/${RIDER_KEYS[i]}`) : undefined;
      if (clip) extras[RIDER_KEYS[i]!] = clip;
    });
    return {
      name, him: clipOf(s, `${name}/him`), her: clipOf(s, `${name}/her`), camera: clipOf(s, bareCam ? `bare.${name}/camera` : `${name}/camera`),
      pov: s.clips.get(`${name}/pov`) ?? null, meta: s.meta[`${name}/him`]!, ...(this.riders ? { extras } : {}),
    };
  }

  /** All of them are on him at once. */
  get together(): boolean {
    return this.riders !== null;
  }

  /** Who farts on a press: the girl on him, or every girl on him with her key in the part. */
  private actors(): Array<{ t: { id: FartGirlId; gas: number; used: number }; key: string }> {
    if (!this.riders) return [{ t: this.girl, key: 'her' }];
    return this.riders.flatMap((id, i) => {
      const t = this.turns.find((x) => x.id === id);
      return t ? [{ t, key: RIDER_KEYS[i]! }] : [];
    });
  }

  /** The gas the bar plays on: hers, or the fullest of the girls on him. */
  private get barGas(): number {
    return Math.max(...this.actors().map((a) => a.t.gas));
  }

  /** She is Bare now (the dress level, or she took them off). */
  get bare(): boolean {
    return this.bareQ.bare;
  }

  /** E3A: the girl on him now, every girl of the session, the position playing. */
  get girlNow(): FartGirlId {
    return this.girl.id;
  }

  get girlIds(): FartGirlId[] {
    return this.turns.map((t) => t.id);
  }

  get positionNow(): PositionId {
    return this.position;
  }

  get farts(): number {
    return this.rec.farts;
  }

  get meterNow(): number {
    return this.meter.meter;
  }

  start(): void {
    this.player.play(this.setupPart);
    this.phase = 'setup';
    this.phaseT = 0;
    this.publish(true);
  }

  /** One frame (the world's hook while the session runs). */
  frame(dt: number): void {
    const save = game.get().save;
    if (!save || game.get().paused) {
      input.endFrame();
      return;
    }
    if (this.intro) {
      if (!this.intro.frame(dt)) return;
      this.intro = null;
      this.player.pov = this.povBefore;
      game.set({ phase: 'session' });
      this.player.play(this.setupPart);
      this.toAim();
      return;
    }
    this.phaseT += dt;
    this.clock += dt;
    if (input.take('KeyV')) {
      // POV works with Bare too (core/dress.ts povAllowed).
      if (!povAllowed(save.dress, 'session')) game.toast('No POV here (the film cameras only).', 2.5);
      else this.player.pov = !this.player.pov;
    }
    for (const p of [...this.pending]) {
      if (this.clock < p.reachAt) continue;
      this.pending.splice(this.pending.indexOf(p), 1);
      this.meter = addFart(this.meter, p.stink, POSITION_STINK[this.position], save.tolerance);
    }
    // E3A: a rated round is for rating, not for fainting (GAME_PLAN 8): every girl gets to do her acts.
    if (this.modes.mode === 'rate') this.meter = { ...this.meter, meter: Math.min(RATE_METER, this.meter.meter) };
    if (this.faintPredicted && this.faintBeat && this.player.t >= (this.player.part?.meta.reachAt ?? 0)) this.meter = { ...this.meter, meter: FAINT_AT };
    else if (this.phase === 'break') this.meter = { ...tickMeter(this.meter, dt), meter: Math.max(0, this.meter.meter - BREAK_DRAIN * dt) };
    else if (this.phase !== 'faint' && this.phase !== 'done' && this.phase !== 'ask') this.meter = tickMeter(this.meter, dt);
    const bar = this.phase === 'aim' || this.phase === 'run' ? this.phase : null;
    const pressed = input.take('Space') || input.take('Enter') || input.take('KeyF') || (!!bar && playSettings().autoBar
      && this.auto.press({ phase: bar, key: `${bar}:${this.run}:${this.rec.farts}`, aimT: this.aimT, period: this.period(), zones: zonesFor(this.barGas, bar === 'run') }));
    // Between beats the stage idles (its setup loop) under the bar.
    if (this.player.done && this.player.part === this.setupPart) this.player.play(this.setupPart, { from: 0.3 });
    else if (this.player.done && this.phase !== 'faint' && this.phase !== 'done') this.player.play(this.setupPart);
    switch (this.phase) {
      case 'setup':
        if (this.phaseT >= SETUP) this.toAim();
        break;
      case 'aim':
        this.aimT += dt;
        // W5: the build-up (the fart box, the dutch oven) can bring the faint between beats.
        if (fainted(this.meter)) this.buildUpFaint();
        else if (outOfGas(this.barGas) && this.pending.length === 0 && !this.nextTurn(true)) this.finish('survived');
        else if (pressed) this.hit(this.zoneNow(false), 1);
        break;
      case 'run':
        this.aimT += dt;
        if (pressed) this.hit(this.zoneNow(true), this.run);
        else if (this.phaseT >= RUN_WINDOW) this.toPlaying();
        break;
      case 'playing':
        if (fainted(this.meter) && this.faintPredicted) this.toFaint();
        else if (fainted(this.meter) && this.pending.length === 0) this.buildUpFaint();
        else if (this.clock - this.beatAt >= BEAT_PLAYS && this.pending.length === 0 && (this.modes.roundOver || !this.nextTurn())) this.nextBar();
        break;
      case 'break':
        this.breakLeft -= dt;
        // (A turn's swap is also between beats: her questions may come here.)
        if (this.breakLeft <= 0) this.nextBar();
        break;
      case 'faint':
        this.faintFrame(dt);
        break;
      default:
        break;
    }
    this.player.update(dt);
    this.publish(false, dt);
    input.endFrame();
  }

  private period(): number {
    return periodFor(this.rec.farts) * (this.phase === 'run' ? 0.7 : 1);
  }

  private zoneNow(run: boolean): HitZone {
    return zoneAt(cursorAt(this.aimT, this.period()), zonesFor(this.barGas, run));
  }

  private toAim(): void {
    this.phase = 'aim';
    this.phaseT = 0;
    this.aimT = this.r() * 0.6;
    this.run = 1;
  }

  /** W5: the meter reached the faint with no tap-out beat coming (the build-up): the faint as a predicted one. */
  private buildUpFaint(): void {
    this.faintPredicted = true;
    this.toFaint();
  }

  /** Between beats: her question when it is due (W6; W5: her all-fours one in the floor session), else the next bar. */
  private nextBar(): void {
    // E2B: a rated round or a guess is over once its acts are done (its screen follows, no result card).
    if (this.modes.roundOver) {
      this.finish('survived');
      return;
    }
    const due = this.bareQ.due(this.meter.meter, this.rec.farts, this.faintPredicted);
    if (!due) {
      if (this.position === 'floor_facesit' && this.fours?.due(this.meter.meter, this.rec.farts, this.faintPredicted)) this.askFours(this.fours);
      else if (!this.askEscalation()) this.toAim();
      return;
    }
    this.phase = 'ask';
    this.phaseT = 0;
    this.publish(true);
    void this.bareQ.ask(due, this.rec.farts).then(async (choice) => {
      if (choice === 'off') await goBare(() => this.wentBare(), this.onBare ?? undefined);
      if (this.phase === 'ask') this.toAim();
    });
  }

  /** W5: her "Want me on all fours?"; yes: under a dip to black, the session goes on with her on all fours. */
  private askFours(q: FoursQuestion): void {
    this.phase = 'ask';
    this.phaseT = 0;
    this.publish(true);
    void q.run((set) => this.switchTo(set, 'all_fours')).then(() => {
      if (this.phase === 'ask' && !this.intro) this.toAim();
    });
  }

  /** The new position's cut scene (its set's `intro` part), then its bar; his eyes as they were. */
  private playIntro(set: ClipSet): void {
    const save = game.get().save;
    if (!save || !hasIntro(set)) return;
    this.povBefore = this.player.pov;
    this.intro = new SessionIntro(this.player, set, this.girl.id, povAllowed(save.dress, 'session'));
    game.set({ phase: 'cutscene', prompt: null });
    this.intro.start();
  }

  /** E3A: the hooks' next question, if one is due (the bar waits); his answer's change applied. */
  private askEscalation(): boolean {
    if (this.faintPredicted || fainted(this.meter)) return false;
    const moods = game.get().save?.girls;
    const q = this.escalation.next({
      situation: this.req.situation, position: this.position, mode: this.modes.mode,
      girls: [this.girl, ...this.turns.filter((t) => t !== this.girl)].map((t) => ({ id: t.id, gas: t.gas, mood: moods?.[t.id].mood ?? 50 })),
      // (Paced by presses: all of them at once give several farts each.)
      meter: this.meter.meter, farts: this.presses, seconds: this.clock,
    });
    if (!q) return false;
    this.phase = 'ask';
    this.phaseT = 0;
    this.publish(true);
    void this.escalation.ask(q).then(async (choice) => {
      const change = choice.change;
      if (change?.kind === 'break') {
        if (this.phase === 'ask') this.takeBreak(Math.min(BREAK_SECONDS, change.seconds));
        return;
      }
      if (change?.kind === 'turns') this.turnEvery = 1;
      else if (change) await this.onChange?.(change);
      if (this.phase === 'ask' && !this.intro) this.toAim();
    });
    return true;
  }

  /** E3A: a friend joins (the world has her on the bench): her own gas, her turns. */
  join(id: FartGirlId): void {
    const gas = game.get().save?.girls[id].gas ?? 0;
    if (!this.turns.some((t) => t.id === id)) this.turns.push({ id, gas, used: 0 });
    this.riders = null;
    this.turnFarts = this.turnEvery;
  }

  /**
   * W5: another position's library from here (the floor's all fours): its setup on air, its stink strength. `riders`:
   * all of them on him at once there (engine/together.ts), in the order of the set's parts.
   */
  switchTo(set: ClipSet, position: PositionId, riders: FartGirlId[] | null = null): void {
    this.set = set;
    this.riders = riders;
    const lead = riders && this.turns.find((t) => t.id === riders[0]);
    if (lead) this.girl = lead;
    this.position = position;
    this.positions.add(position);
    this.setupPart = this.part('setup');
    this.player.play(this.setupPart);
    // All fours is a move of both of them: its cut scene first (scene/foursIntroScene.ts).
    if (position === 'all_fours') this.playIntro(set);
    this.publish(true);
  }

  /** Under the dip to black: the Bare coverage's cameras from here (the part on air carries on; POV stays as it was). */
  private wentBare(): void {
    this.setupPart = this.part('setup');
    const cur = this.player.part;
    if (!cur) return;
    const next = cur.name === 'setup' ? this.setupPart : this.part(cur.name);
    this.player.play(next, { from: this.player.t, kind: this.player.kind, run: this.player.run, answer: this.player.answer });
  }

  private toPlaying(): void {
    this.phase = 'playing';
    this.phaseT = 0;
  }

  /**
   * E2A, two girls taking turns: after TURN_FARTS of hers (or when she has no gas left), the next girl with gas takes
   * her place: a short break while the world swaps the rider (onTurn). False when nobody else can.
   */
  private nextTurn(force = false): boolean {
    if (this.riders || this.turns.length < 2 || !this.onTurn || (!force && this.turnFarts < this.turnEvery)) return false;
    const i = this.turns.indexOf(this.girl);
    for (let k = 1; k < this.turns.length; k++) {
      const next = this.turns[(i + k) % this.turns.length]!;
      if (outOfGas(next.gas)) continue;
      this.girl = next;
      this.bareQ.girl = next.id;
      this.turnFarts = 0;
      this.phase = 'break';
      this.phaseT = 0;
      this.breakLeft = TURN_BREAK;
      this.onTurn(next.id);
      return true;
    }
    return false;
  }

  takeBreak(seconds: number): void {
    this.phase = 'break';
    this.phaseT = 0;
    this.breakLeft = seconds;
    game.toast('A break. He catches his breath.', Math.min(4, seconds));
  }

  /** A press: the fart she can afford, its beat (or a run's follow-up), the meter it will bring. */
  private hit(pressedZone: HitZone, runIndex: number): void {
    const save = game.get().save!;
    // Everyone on him gives what she can: one girl, or all of them on the same press (engine/together.ts).
    const acts = this.actors().flatMap(({ t, key }) => {
      const z = affordable(pressedZone, t.gas);
      if (!z) return [];
      const flavour = save.girls[t.id].flavour;
      const kind = runIndex > 1 ? (z === 'deadly' || z === 'strong' ? 'sputter' : 'puff') : withSignature(t.id, z, kindFor(z, flavour, this.r), this.r);
      const stink = stinkOf(z, POSITION_STINK[this.position], flavour ? FOODS[flavour].stink : 1, runIndex - 1);
      return [{ t, key, zone: z, kind, stink, flavour }];
    });
    if (!acts.length) {
      this.finish('survived');
      return;
    }
    this.presses++;
    const { zone, kind } = acts[0]!;
    // Each one's whole stink: two at once is double, three triple.
    const felt = acts.reduce((sum, a, i) => sum + trained(a.stink) * (i ? TOGETHER_SHARE : 1), 0);
    const queued = this.pending.reduce((s, p) => s + sessionGain(p.stink, save.tolerance), 0);
    const after = this.meter.meter + queued + sessionGain(felt, save.tolerance);
    const answer = this.faintPredicted ? 'none' : answerFor(this.modes.mode === 'rate' ? Math.min(RATE_METER, after) : after, this.r, zone);
    for (const a of acts) {
      a.t.gas = Math.max(0, a.t.gas - HITS[a.zone].gas);
      a.t.used += HITS[a.zone].gas;
    }
    let reachAt: number;
    // A run's follow-up that finishes him plays the tap-out beat like a first hit (W2: without it the faint waited for
    // a faint cut that never came and the session froze at 100).
    if (runIndex === 1 || answer === 'tapout') {
      this.turnFarts++;
      const beat = this.part(`beat${BEAT_OF[answer]}`);
      const giving = new Set(acts.map((a) => a.key));
      this.player.play(beat, {
        kind, run: 1, answer, kinds: Object.fromEntries(acts.map((a) => [a.key, a.kind])),
        ...(this.riders ? { mute: new Set(RIDER_KEYS.filter((k) => !giving.has(k))) } : {}),
      });
      const fartAt = (beat.meta.fartAt as number | undefined) ?? 1.5;
      reachAt = this.clock + ((beat.meta.reachAt as number | undefined) ?? fartAt + 1.4);
      const bestBefore = this.rec.bestStink;
      acts.forEach((a, i) => {
        this.rec = recordFart(this.rec, a.zone, a.kind, a.stink, i ? 1 : runIndex, HITS[a.zone].gas, this.clock + fartAt + i * 0.25);
      });
      if (this.rec.bestStink > bestBefore) this.bestBeat = { part: beat, kind, answer };
      this.lastFartAt = this.clock + fartAt;
      this.beatAt = this.clock;
      this.faintBeat = answer === 'tapout';
      this.modes.noteAct();
    } else {
      // A run's follow-up: a quick short one after the last (no new cuts; his answer to the first carries on).
      const at = Math.max(this.clock + 0.25, this.lastFartAt + RUN_GAP);
      acts.forEach((a, i) => {
        this.player.extraFart(at - this.clock + i * 0.18, a.key === 'her' ? undefined : a.key);
        this.rec = recordFart(this.rec, a.zone, a.kind, a.stink, i ? 1 : runIndex, HITS[a.zone].gas, at + i * 0.18);
      });
      this.lastFartAt = at;
      reachAt = at + 1.2;
    }
    this.pending.push({ reachAt, stink: felt });
    for (const a of acts) this.hooks.onFart?.({ girl: a.t.id, zone: a.zone, kind: a.kind, stink: a.stink, food: a.flavour });
    if (answer === 'tapout' && !this.faintPredicted) this.faintPredicted = true;
    useSessionUi.setState({ lastHit: zone });
    if (startsRun(zone) && runIndex < MAX_RUN && !this.faintPredicted && this.modes.allowsRun) {
      this.phase = 'run';
      this.phaseT = 0;
      this.run = runIndex + 1;
      this.aimT = this.r() * 0.3;
    } else this.toPlaying();
  }

  private toFaint(): void {
    this.phase = 'faint';
    this.phaseT = 0;
    this.rec = { ...this.rec, faintAt: this.clock };
    // A faint with no tap-out beat on air (a run's follow-up predicted it, or the meter got there between beats): the
    // tap-out beat from just before its faint cut, so the frame still freezes on him (PASSED OUT) and she smirks. Without
    // it the frame waited for a faint cut the beat on air does not have (the smoke check hung there).
    if (this.player.part?.meta.faintCutAt === undefined) {
      const tap = this.part(`beat${BEAT_OF.tapout}`);
      const cut = Number(tap.meta.faintCutAt ?? 0);
      this.player.play(tap, { from: Math.max(0, cut - FAINT_LEAD), silentFarts: true, kind: this.player.kind, answer: 'tapout' });
    }
  }

  /** The tap-out beat runs to its faint cut; the frame freezes (PASSED OUT), then her smirk, then the card. */
  private faintFrame(dt: number): void {
    const p = this.player;
    const meta: ClipMeta = p.part?.meta ?? { duration: 0 };
    // A part without a faint cut freezes a second into the faint (a fixed point: the part's time when the faint began).
    const cut = (meta.faintCutAt as number | undefined) ?? p.t - this.phaseT;
    const smirkAt = (meta.smirkAt as number | undefined) ?? cut + 1;
    if (!this.smirked && this.frozen === 0 && p.t >= cut + FREEZE_AFTER_CUT) {
      p.paused = true;
      this.frozen = FREEZE_HOLD;
      useSessionUi.setState({ passedOut: true });
    } else if (this.frozen > 0) {
      this.frozen -= dt;
      if (this.frozen <= 0) {
        this.frozen = -1;
        this.smirked = true;
        p.paused = false;
        p.pov = false;
        useSessionUi.setState({ passedOut: false });
      }
    }
    if (this.smirked && (p.t >= smirkAt + 3 || p.done)) this.finish('fainted');
  }

  /** The card's replay: the best fart's beat again, from a little before the fart, for 5.6 s. */
  replayBest(): Promise<void> {
    const best = this.bestBeat;
    if (!best) return Promise.resolve();
    this.player.play(this.part(best.part.name), { from: 0.3, kind: best.kind, answer: best.answer });
    return new Promise((done) => window.setTimeout(done, 5600));
  }

  /** He stopped it (engine/sessionCancel.ts): the gas spent and his meter, no card. */
  cancel(): void {
    if (this.phase === 'done') return;
    this.phase = 'done';
    const save = game.get().save;
    if (save) game.set({ save: cancelSession(save, this.meter.meter, this.turns.map((g) => ({ id: g.id, gasUsed: g.used }))) });
  }

  finish(outcome: 'fainted' | 'survived'): void {
    if (this.phase === 'done') return;
    this.phase = 'done';
    const save = game.get().save!;
    // Gas per girl who took a turn (E2A); only a session for the faint counts for the record (E2B's modes).
    const applied = applySession(save, this.rec, outcome, this.meter.meter, this.turns.map((g) => ({ id: g.id, gasUsed: g.used })), this.modes.mode === 'faint');
    const result: SessionResult = { ...applied.result, mode: this.modes.mode };
    game.set({ save: applied.save });
    useSessionUi.setState({ result, passedOut: false });
    this.publish(true);
    this.onDone?.(result);
  }

  private publish(force: boolean, dt = 0): void {
    this.uiT += dt;
    if (!force && this.uiT < 1 / 30) return;
    this.uiT = 0;
    const g = this.girl;
    useSessionUi.setState({
      phase: this.phase,
      cursor: this.phase === 'aim' || this.phase === 'run' ? cursorAt(this.aimT, this.period()) : useSessionUi.getState().cursor,
      zones: zonesFor(this.barGas, this.phase === 'run'),
      run: this.run,
      runLeft: this.phase === 'run' ? Math.max(0, 1 - this.phaseT / RUN_WINDOW) : 0,
      ring: Math.min(1, this.meter.sinceFart / RECOVER_AFTER),
      meter: this.meter.meter,
      gas: g.gas,
      farts: this.rec.farts,
      girl: g.id,
      girls: this.turns.map((t) => ({ id: t.id, gas: t.gas })),
      together: this.riders ? this.riders.length : 0,
      position: this.position,
      pov: this.player.pov,
      povOff: false,
      breakLeft: Math.max(0, this.breakLeft),
      mode: this.modes.mode,
      rival: null,
      acts: this.modes.rateTotal ? { done: this.modes.acts, total: this.modes.rateTotal } : null,
    });
  }
}
