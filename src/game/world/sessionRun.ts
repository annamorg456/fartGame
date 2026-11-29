// A session while it plays (docs/GAME_PLAN.md §5, §7): a press on the sweeping bar is a hit (her gas sets the zones and
// what she can afford), each hit a film beat a moment ahead of the playhead (scene/session.ts), STRONG or DEADLY opens a
// quick bar for a follow-up (runs of 2 to 3), the smell raises his meter by the position (core/stink.ts), a long pause
// lets it recover; at 100 he faints (tap-out, freeze-frame, crash zoom, PASSED OUT, her smirk, the card). Every girl her
// own gas, turns under a cut, questions between farts (world/sessionTalk.ts) that can rebuild the stage; out of gas
// before the faint: he survived. A rated round, a guess and the duel: world/sessionModes.ts.
import { playback } from '../../app/playback.ts';
import { docs } from '../../document/store.ts';
import { affordable, cursorAt, kindFor, MAX_RUN, outOfGas, periodFor, RUN_WINDOW, startsRun, zoneAt, zonesFor } from '../core/bar.ts';
import type { FartGirlId, PositionId, SessionHooks, SessionRequest } from '../core/contracts.ts';
import { POSITION_STINK } from '../core/positions.ts';
import { rand, type Rand } from '../core/random.ts';
import { answerFor, applySession, emptyRecord, recordFart, type SessionRecord, type SessionResult } from '../core/session.ts';
import { addFart, FAINT_AT, fainted, freshMeter, HITS, type HitZone, type MeterState, type PositionId as StinkPosition, RECOVER_AFTER, sessionGain, stinkOf, tickMeter } from '../core/stink.ts';
import { FOODS } from '../data/foods.ts';
import type { GameKit } from '../kit/loadKit.ts';
import { writeFart } from '../session/fartWriter.ts';
import { editDoc } from './docEdit.ts';
import { input } from './input.ts';
import { loadScene, playFilm } from './scenes.ts';
import { AutoBar } from './autoBar.ts';
import { SessionPov } from './sessionPov.ts';
import { playSettings, trained } from './playSettings.ts';
import { SessionModes } from './sessionModes.ts';
import { withSignature } from '../core/director/people.ts';
import { askBetweenFarts, type SessionTalkHost } from './sessionTalk.ts';
import { setSceneFocus } from './houseLights.ts';
import { type BarPhase, useSessionUi } from './sessionUi.ts';
import { game } from './store.ts';
import { addExpression } from './timelineWrite.ts';

export { useSessionUi, type BarPhase, type SessionUi } from './sessionUi.ts';

type Live = InstanceType<GameKit['LiveSession']>;

/** How long after the setup shot the first bar comes (s), and how long a beat plays before the next bar. */
const SETUP = 2.6;
const BEAT_PLAYS = 4.6;
/** The follow-up fart of a run comes this long after the previous one (s). */
const RUN_GAP = 0.95;
/** A break: his meter comes down this much a second. */
const BREAK_DRAIN = 2.5;

interface Pending { reachAt: number; stink: number; zone: HitZone }
interface GirlGas { id: FartGirlId; gas: number; used: number }

export class SessionRun implements SessionTalkHost {
  private readonly r: Rand;
  private meter: MeterState;
  private rec: SessionRecord = emptyRecord();
  private phase: BarPhase = 'setup';
  private phaseT = 0;
  private aimT = 0;
  private run = 1;
  private lastFartAt = 0;
  private pending: Pending[] = [];
  private faintPredicted = false;
  private faintAt = 0;
  private readonly pov = new SessionPov();
  private uiT = 0;
  private breakLeft = 0;
  private smirked = false;
  /** Auto timing (a setting, world/autoBar.ts). */
  private readonly auto = new AutoBar();
  readonly girls: GirlGas[];
  turn = 0;
  /** Take turns after every fart (several girls). */
  turns: boolean;
  readonly asked: string[] = [];
  /** Every position this session has played in (the story counts each). */
  readonly used = new Set<PositionId>();
  /** A rated round's acts, the duel's rival (sessionModes.ts). */
  readonly modes: SessionModes;
  lastAskAt = 0;
  onDone: ((result: SessionResult) => void) | null = null;

  constructor(private live: Live, seed: number, public req: SessionRequest, readonly hooks: SessionHooks,
    private readonly rebuild: (req: SessionRequest) => Live, readonly friends: () => FartGirlId[]) {
    const save = game.get().save!;
    this.r = rand(seed);
    this.meter = freshMeter(save.meter);
    this.girls = req.girls.map((id) => ({ id, gas: save.girls[id].gas, used: 0 }));
    this.turns = this.girls.length > 1 && live.canSwap;
    this.used.add(req.position);
    this.modes = new SessionModes(req);
  }

  get rng(): Rand {
    return this.r;
  }

  get farts(): number {
    return this.rec.farts;
  }

  get meterNow(): number {
    return this.meter.meter;
  }

  get seconds(): number {
    return this.now;
  }

  /** The stage that plays now (its after-spot for free roam). */
  get stage(): Live['stage'] {
    return this.live.stage;
  }

  private get current(): GirlGas {
    return this.girls[this.turn] ?? this.girls[0]!;
  }

  private get position(): StinkPosition {
    return POSITION_STINK[this.req.position];
  }

  start(): void {
    loadScene(this.live.doc);
    playFilm(this.live.opening.id);
    this.phase = 'setup';
    this.phaseT = 0;
    this.publish(true);
  }

  private get now(): number {
    return playback.get().time;
  }

  /** One frame (the world driver, while the session phase runs). */
  frame(dt: number): void {
    const save = game.get().save;
    if (!save) return;
    this.phaseT += dt;
    if (input.take('KeyV')) this.pov.toggle(this.live, this.now);
    // A long session: more timeline before the playhead reaches its end.
    if (this.phase !== 'done' && this.now > docs.store.getState().doc.timeline.duration - 60) this.live.extend(300);
    // The smell reaches him.
    const t = this.now;
    for (const p of [...this.pending]) {
      if (t < p.reachAt) continue;
      this.pending.splice(this.pending.indexOf(p), 1);
      this.meter = addFart(this.meter, p.stink, this.position, save.tolerance);
    }
    // The fart that finishes him does (the prediction ignored the recovery while it came).
    if (this.faintPredicted && t >= this.faintAt) this.meter = { ...this.meter, meter: FAINT_AT };
    else if (this.phase === 'break') this.meter = { ...tickMeter(this.meter, dt), meter: Math.max(0, this.meter.meter - BREAK_DRAIN * dt) };
    else if (this.phase !== 'faint' && this.phase !== 'done' && this.phase !== 'ask') this.meter = tickMeter(this.meter, dt);
    if (this.phase !== 'faint' && this.phase !== 'done' && this.phase !== 'ask') this.modes.tick(dt);
    const bar = this.phase === 'aim' || this.phase === 'run' ? this.phase : null;
    const pressed = input.take('Space') || input.take('Enter') || input.take('KeyF') || (!!bar && playSettings().autoBar
      && this.auto.press({ phase: bar, key: `${bar}:${this.run}:${this.rec.farts}`, aimT: this.aimT, period: this.period(), zones: zonesFor(this.current.gas, bar === 'run') }));
    switch (this.phase) {
      case 'setup':
        if (this.phaseT >= SETUP) this.toAim();
        break;
      case 'aim':
        this.aimT += dt;
        if (outOfGas(this.current.gas) && this.pending.length === 0 && !this.nextWithGas()) {
          this.finish('survived');
          break;
        }
        if (pressed) this.hit(this.zoneNow(false), 1);
        break;
      case 'run':
        this.aimT += dt;
        if (pressed) this.hit(this.zoneNow(true), this.run);
        else if (this.phaseT >= RUN_WINDOW) this.toPlaying();
        break;
      case 'playing':
        if (fainted(this.meter) && this.faintPredicted) this.toFaint();
        else if (this.modes.rivalDone(t)) this.finish('survived');
        else if (this.phaseT >= BEAT_PLAYS && this.pending.length === 0 && !this.modes.rivalGoing) this.afterBeat();
        break;
      case 'break':
        this.breakLeft -= dt;
        if (this.breakLeft <= 0) this.toAim();
        break;
      case 'faint':
        this.faintFrame();
        break;
      case 'ask':
      case 'done':
        break;
    }
    this.publish(false, dt);
  }

  private period(): number {
    return periodFor(this.rec.farts) * (this.phase === 'run' ? 0.7 : 1);
  }

  private zoneNow(run: boolean): HitZone {
    return zoneAt(cursorAt(this.aimT, this.period()), zonesFor(this.current.gas, run));
  }

  /** The next girl with gas (turns, or the current one ran out): true when there is one (her turn now). */
  private nextWithGas(): boolean {
    if (!this.live.canSwap) return false;
    for (let k = 1; k <= this.girls.length; k++) {
      const i = (this.turn + k) % this.girls.length;
      if (i === this.turn || outOfGas(this.girls[i]!.gas)) continue;
      this.giveTurn(i);
      return true;
    }
    return false;
  }

  private giveTurn(i: number): void {
    if (i === this.turn) return;
    this.turn = i;
    this.live.swap(this.girls[i]!.id, this.now + 0.4);
  }

  /** A beat has played: a turn for the next girl, a question, or the bar again. */
  private afterBeat(): void {
    // A rated round is over once every girl has done her acts (the rating screen follows).
    if (this.modes.roundOver) {
      this.finish('survived');
      return;
    }
    if (this.turns && this.girls.length > 1) this.nextWithGas();
    if (askBetweenFarts(this)) {
      this.phase = 'ask';
      this.phaseT = 0;
      return;
    }
    this.toAim();
  }

  /** The bar again (after a question, a break, a rebuild). */
  toAim(): void {
    this.phase = 'aim';
    this.phaseT = 0;
    this.aimT = this.r() * 0.6;
    this.run = 1;
  }

  /** A break of `seconds`: no farts, his meter comes down. */
  takeBreak(seconds: number): void {
    this.phase = 'break';
    this.phaseT = 0;
    this.breakLeft = seconds;
    game.toast('A break. He catches his breath.', Math.min(4, seconds));
  }

  /** A change of position, cast or room: the stage is built again and the session goes on from its setup shot. */
  relive(req: SessionRequest): void {
    const save = game.get().save!;
    for (const p of this.pending) this.meter = addFart(this.meter, p.stink, this.position, save.tolerance);
    this.pending = [];
    for (const id of req.girls) if (!this.girls.some((g) => g.id === id)) this.girls.push({ id, gas: save.girls[id].gas, used: 0 });
    this.req = req;
    this.used.add(req.position);
    // A new stage, a new document: the replay can only show a fart of this one.
    this.rec = { ...this.rec, bestAt: null };
    const order = [this.current.id, ...this.girls.map((g) => g.id).filter((id) => id !== this.current.id)];
    this.live = this.rebuild({ ...req, girls: order });
    setSceneFocus({ x: this.live.stage.focus[0], z: this.live.stage.focus[2] });
    this.turn = this.girls.findIndex((g) => g.id === order[0]);
    this.turns = this.girls.length > 1 && this.live.canSwap;
    if (this.pov.on) this.pov.toggle(this.live, this.now);
    this.start();
  }

  private toPlaying(): void {
    this.phase = 'playing';
    this.phaseT = 0;
  }

  /** A press: the fart she can afford, its beat (or a run's follow-up), the meter it will bring. */
  private hit(pressedZone: HitZone, runIndex: number): void {
    const save = game.get().save!;
    const girl = this.current;
    const zone = affordable(pressedZone, girl.gas);
    if (!zone) {
      if (!this.nextWithGas()) this.finish('survived');
      return;
    }
    const flavour = save.girls[girl.id].flavour;
    // Her signature kind leans her farts (lane LA's profiles: Sophie long, Kiki sputter, Elena deadly, Maya silent).
    const kind = runIndex > 1 ? (zone === 'deadly' || zone === 'strong' ? 'sputter' : 'puff') : withSignature(girl.id, zone, kindFor(zone, flavour, this.r), this.r);
    const food = flavour ? FOODS[flavour].stink : 1;
    const her = this.live.active;
    const raw = stinkOf(zone, this.position, food, runIndex - 1);
    const onHim = this.live.stinkShare(her) === 1;
    const stink = raw * this.live.stinkShare(her);
    // What he feels: the clinic's training softens every fart (the record and the rating games keep the real stink).
    const felt = trained(stink);
    const queued = this.pending.reduce((s, p) => s + sessionGain(p.stink, save.tolerance), 0);
    const after = this.meter.meter + queued + sessionGain(felt, save.tolerance);
    // In the duel a fart on the rival gets his answer (by his meter); his own faint still follows his meter.
    const rivalAfter = !onHim && this.modes.rival ? this.modes.rival.meter.meter + sessionGain(raw, this.modes.rivalTolerance) : null;
    const his = this.faintPredicted ? 'none' : answerFor(after, this.r, zone);
    const answer = rivalAfter !== null && !this.modes.rivalGoing ? answerFor(rivalAfter, this.r, zone) : his;
    girl.gas = Math.max(0, girl.gas - HITS[zone].gas);
    girl.used += HITS[zone].gas;
    // A run's follow-up comes a moment after the last; the first of a bar a lead ahead (her strain, the setup cut).
    const at = runIndex === 1 ? this.now + this.live.lead : Math.max(this.now + 0.25, this.lastFartAt + RUN_GAP);
    this.rec = recordFart(this.rec, zone, kind, stink, runIndex, HITS[zone].gas, at);
    if (runIndex === 1) this.modes.noteAct();
    let reachAt: number;
    if (runIndex === 1) {
      try {
        reachAt = this.live.beat(at, kind, answer === 'cough' ? 'gag' : answer).reachAt;
      } catch (error) {
        // A beat the kit could not write still counts (the meter rises when it would have reached him).
        console.error('session beat', error);
        reachAt = at + 1.4;
      }
      this.lastFartAt = at;
    } else {
      // A run's follow-up: a quick short one after the last (no new cuts; his answer to the first carries on).
      editDoc((d) => {
        writeFart(d, her.id, kind, at, this.r, 1);
        addExpression(d, her.id, 'expr_smirk', at + 0.3, 1.6, 0.7);
      });
      this.lastFartAt = at;
      reachAt = at + 1.2;
    }
    this.pending.push({ reachAt, stink: felt, zone });
    this.modes.rivalFart(raw, this.position, onHim, reachAt);
    this.hooks.onFart?.({ girl: girl.id, zone, kind, stink: raw, food: flavour });
    if (his === 'tapout' && !this.faintPredicted) {
      this.faintPredicted = true;
      this.faintAt = reachAt;
      // The faint lands on his face: a cut a moment after the tap-out starts.
      this.live.cutTo(this.live.shots.profileTight ?? this.live.shots.profileL ?? this.live.shots.face, reachAt + 1.4);
    }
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
    this.rec = { ...this.rec, faintAt: this.now };
  }

  /** The faint: the tap-out plays, the frame freezes on his face with a crash zoom, PASSED OUT, her smirk. */
  private faintFrame(): void {
    const t = this.phaseT;
    const ui = useSessionUi.getState();
    if (t >= 2.4 && !ui.passedOut) {
      playback.pause();
      useSessionUi.setState({ passedOut: true });
    }
    if (t >= 5.0 && ui.passedOut && !playback.get().playing && !this.smirked) {
      this.smirked = true;
      useSessionUi.setState({ passedOut: false });
      this.live.smirk(this.now + 0.05);
      if (this.pov.on) this.pov.toggle(this.live, this.now);
      playback.play();
    }
    if (t >= 8.2) this.finish('fainted');
  }

  /** Ends the session now. */
  finish(outcome: 'fainted' | 'survived'): void {
    if (this.phase === 'done') return;
    this.phase = 'done';
    const save = game.get().save!;
    const applied = applySession(save, this.rec, outcome, this.meter.meter, this.girls.map((g) => ({ id: g.id, gasUsed: g.used })), this.modes.mode === 'faint');
    const duel = this.modes.duelResult(outcome, this.meter.meter);
    const result = { ...applied.result, mode: this.modes.mode, ...(duel ? { duel } : {}) };
    game.set({ save: applied.save });
    useSessionUi.setState({ result, passedOut: false });
    this.onDone?.(result);
  }

  private publish(force: boolean, dt = 0): void {
    this.uiT += dt;
    if (!force && this.uiT < 1 / 30) return;
    this.uiT = 0;
    const sinceFart = this.meter.sinceFart;
    const girl = this.current;
    useSessionUi.setState({
      phase: this.phase,
      cursor: this.phase === 'aim' || this.phase === 'run' ? cursorAt(this.aimT, this.period()) : useSessionUi.getState().cursor,
      zones: zonesFor(girl.gas, this.phase === 'run'),
      run: this.run,
      runLeft: this.phase === 'run' ? Math.max(0, 1 - this.phaseT / RUN_WINDOW) : 0,
      ring: Math.min(1, sinceFart / RECOVER_AFTER),
      meter: this.meter.meter,
      gas: girl.gas,
      farts: this.rec.farts,
      girl: girl.id,
      girls: this.girls.map((g) => ({ id: g.id, gas: g.gas })),
      position: this.req.position,
      breakLeft: Math.max(0, this.breakLeft),
      mode: this.modes.mode,
      rival: this.modes.rival ? { name: this.modes.rival.name, meter: this.modes.rival.meter.meter } : null,
      acts: this.modes.rateTotal ? { done: this.modes.acts, total: this.modes.rateTotal } : null,
    });
  }
}
