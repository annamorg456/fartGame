// The board game on faces and the tolerance duel on the lean runtime (E2B; docs/GAME_PLAN.md §8, §9 chapters 3 and 4;
// the old runtime's sessionRun.ts turns and world/sessionModes.ts): him and Luca on their backs end to end, a girl on
// each face; the girls take turns, one bar each. The first girl's fart lands on him (his answer by his meter: the set's
// beat0..5) and a share reaches Luca; the second girl's lands on Luca (Luca's answer by his meter: luca.beat0..5) and a
// share reaches him (scene/session.ts stinkShare: 0.35). The bar, the zones, the runs, the meter and the faint are
// engine/session.ts's rules. The board game (mode faint) ends at his faint or when both girls are out of gas, Luca
// lasting; the duel (mode duel) also ends when Luca passes out (his tap-out beat, then the card: won), its result by
// SessionModes.duelResult. No Bare question here (the dress level stays as picked; Bare plays the set's Bare cameras).
import { affordable, cursorAt, kindFor, MAX_RUN, outOfGas, periodFor, RUN_WINDOW, startsRun, zoneAt, zonesFor } from '../core/bar.ts';
import type { FartGirlId, SessionHooks, SessionRequest } from '../core/contracts.ts';
import { withSignature } from '../core/director/people.ts';
import { povAllowed } from '../core/dress.ts';
import { POSITION_STINK } from '../core/positions.ts';
import { rand, type Rand } from '../core/random.ts';
import { BEAT_OF } from '../core/reaction.ts';
import { type Answer, answerFor, applySession, cancelSession, emptyRecord, recordFart, type SessionRecord, type SessionResult } from '../core/session.ts';
import { addFart, FAINT_AT, fainted, freshMeter, HITS, type HitZone, type MeterState, RECOVER_AFTER, sessionGain, stinkOf, tickMeter } from '../core/stink.ts';
import { FOODS } from '../data/foods.ts';
import { AutoBar } from '../world/autoBar.ts';
import { input } from '../world/input.ts';
import { playSettings, trained } from '../world/playSettings.ts';
import { NEIGHBOUR_SHARE, SessionModes } from '../world/sessionModes.ts';
import { type BarPhase, useSessionUi } from '../world/sessionUi.ts';
import { game } from '../world/store.ts';
import { type ClipSet, clipOf } from './clips.ts';
import type { ScenePart, ScenePlayer } from './scenePlayer.ts';

const SETUP = 2.6;
const BEAT_PLAYS = 4.6;
const RUN_GAP = 0.95;
const FREEZE_AFTER_CUT = 1.0;
const FAINT_LEAD = 0.4;
const FREEZE_HOLD = 2.6;
/** The extra people of the board set (tools/gamePack/boardGameSet.ts). */
export const BOARD_EXTRAS = ['luca', 'girl2'] as const;

interface Pending { reachAt: number; stink: number }
interface Girl { id: FartGirlId; gas: number; used: number }

/** Which man a turn's fart lands on: the first girl sits on him, the second on Luca. */
export const victimOfTurn = (turn: number): 'him' | 'luca' => (turn === 0 ? 'him' : 'luca');

/** The next turn: the other girl when she has gas, else the same one (null: both are out). */
export function nextTurn(turn: number, gas: readonly number[]): number | null {
  const other = 1 - turn;
  if (!outOfGas(gas[other] ?? 0)) return other;
  return outOfGas(gas[turn] ?? 0) ? null : turn;
}

export class LeanBoardRun {
  readonly modes: SessionModes;
  private readonly r: Rand;
  private meter: MeterState;
  /** Luca's meter outside the duel (his answers); in the duel SessionModes keeps it. */
  private luca: MeterState = freshMeter(0);
  private rec: SessionRecord = emptyRecord();
  private phase: BarPhase = 'setup';
  private phaseT = 0;
  private aimT = 0;
  private run = 1;
  private clock = 0;
  private lastFartAt = -10;
  private beatAt = -10;
  private pending: Pending[] = [];
  private faintPredicted = false;
  private faintBeat = false;
  private frozen = 0;
  private smirked = false;
  private uiT = 0;
  private turn = 0;
  private readonly auto = new AutoBar();
  private readonly girls: [Girl, Girl];
  private readonly setupPart: ScenePart;
  private bestBeat: { part: ScenePart; kind: string; answer: Answer } | null = null;
  onDone: ((result: SessionResult) => void) | null = null;

  constructor(private readonly player: ScenePlayer, private readonly set: ClipSet, readonly req: SessionRequest, readonly hooks: SessionHooks, seed: number) {
    const save = game.get().save!;
    this.r = rand(seed);
    this.meter = freshMeter(save.meter);
    const [a, b] = [req.girls[0] ?? 'sophie', req.girls[1] ?? 'kiki'];
    this.girls = [{ id: a, gas: save.girls[a].gas, used: 0 }, { id: b, gas: save.girls[b].gas, used: 0 }];
    this.modes = new SessionModes(req);
    this.setupPart = this.part('setup');
  }

  /** A part with every person of the set (Bare: the set's own Bare cameras when it has them). */
  private part(name: string): ScenePart {
    const s = this.set;
    const bare = game.get().save?.dress === 'bare' && s.clips.has(`bare.${name}/camera`);
    const extras: Record<string, ReturnType<typeof clipOf>> = {};
    for (const k of BOARD_EXTRAS) if (s.clips.has(`${name}/${k}`)) extras[k] = clipOf(s, `${name}/${k}`);
    return {
      name, him: clipOf(s, `${name}/him`), her: clipOf(s, `${name}/her`), camera: clipOf(s, bare ? `bare.${name}/camera` : `${name}/camera`),
      pov: s.clips.get(`${name}/pov`) ?? null, meta: s.meta[`${name}/him`]!, extras,
    };
  }

  get bare(): boolean {
    return game.get().save?.dress === 'bare';
  }

  get farts(): number {
    return this.rec.farts;
  }

  get meterNow(): number {
    return this.meter.meter;
  }

  private get lucaMeter(): MeterState {
    return this.modes.rival?.meter ?? this.luca;
  }

  start(): void {
    this.player.play(this.setupPart);
    this.phase = 'setup';
    this.phaseT = 0;
    this.publish(true);
  }

  frame(dt: number): void {
    const save = game.get().save;
    if (!save || game.get().paused) {
      input.endFrame();
      return;
    }
    this.phaseT += dt;
    this.clock += dt;
    if (input.take('KeyV')) {
      if (!povAllowed(save.dress, 'session')) game.toast('No POV here (the film cameras only).', 2.5);
      else this.player.pov = !this.player.pov;
    }
    for (const p of [...this.pending]) {
      if (this.clock < p.reachAt) continue;
      this.pending.splice(this.pending.indexOf(p), 1);
      this.meter = addFart(this.meter, p.stink, POSITION_STINK.floor_facesit, save.tolerance);
    }
    if (this.faintPredicted && this.faintBeat && this.player.t >= (this.player.part?.meta.reachAt ?? 0)) this.meter = { ...this.meter, meter: FAINT_AT };
    else if (this.phase !== 'faint' && this.phase !== 'done') {
      this.meter = tickMeter(this.meter, dt);
      this.modes.tick(dt);
      if (!this.modes.rival) this.luca = tickMeter(this.luca, dt);
    }
    const bar = this.phase === 'aim' || this.phase === 'run' ? this.phase : null;
    const g = this.girls[this.turn]!;
    const pressed = input.take('Space') || input.take('Enter') || input.take('KeyF') || (!!bar && playSettings().autoBar
      && this.auto.press({ phase: bar, key: `${bar}:${this.run}:${this.rec.farts}`, aimT: this.aimT, period: this.period(), zones: zonesFor(g.gas, bar === 'run') }));
    if (this.player.done && this.player.part === this.setupPart) this.player.play(this.setupPart, { from: 0.3 });
    else if (this.player.done && this.phase !== 'faint' && this.phase !== 'done' && !this.modes.rivalGoing) this.player.play(this.setupPart);
    switch (this.phase) {
      case 'setup':
        if (this.phaseT >= SETUP) this.toAim();
        break;
      case 'aim':
        this.aimT += dt;
        if (outOfGas(g.gas) && this.pending.length === 0 && !this.nextGirl()) this.finish('survived');
        else if (pressed) this.hit(this.zoneNow(false), 1);
        break;
      case 'run':
        this.aimT += dt;
        if (pressed) this.hit(this.zoneNow(true), this.run);
        else if (this.phaseT >= RUN_WINDOW) this.toPlaying();
        break;
      case 'playing':
        if (fainted(this.meter) && this.faintPredicted) this.toFaint();
        else if (this.modes.rivalDone(this.clock)) this.finish('survived');
        else if (this.clock - this.beatAt >= BEAT_PLAYS && this.pending.length === 0 && !this.modes.rivalGoing) this.afterBeat();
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
    return zoneAt(cursorAt(this.aimT, this.period()), zonesFor(this.girls[this.turn]!.gas, run));
  }

  private toAim(): void {
    this.phase = 'aim';
    this.phaseT = 0;
    this.aimT = this.r() * 0.6;
    this.run = 1;
  }

  private toPlaying(): void {
    this.phase = 'playing';
    this.phaseT = 0;
  }

  /** The other girl's turn when she has gas; false when neither has any left. */
  private nextGirl(): boolean {
    const next = nextTurn(this.turn, this.girls.map((x) => x.gas));
    if (next === null) return false;
    this.turn = next;
    return true;
  }

  private afterBeat(): void {
    if (!this.nextGirl()) {
      this.finish('survived');
      return;
    }
    this.toAim();
  }

  takeBreak(): void {
    // No breaks in the board game.
  }

  private hit(pressedZone: HitZone, runIndex: number): void {
    const save = game.get().save!;
    const girl = this.girls[this.turn]!;
    const zone = affordable(pressedZone, girl.gas);
    if (!zone) {
      if (!this.nextGirl()) this.finish('survived');
      else this.toAim();
      return;
    }
    const flavour = save.girls[girl.id].flavour;
    const kind = runIndex > 1 ? (zone === 'deadly' || zone === 'strong' ? 'sputter' : 'puff') : withSignature(girl.id, zone, kindFor(zone, flavour, this.r), this.r);
    const food = flavour ? FOODS[flavour].stink : 1;
    const raw = stinkOf(zone, POSITION_STINK.floor_facesit, food, runIndex - 1);
    const onHim = victimOfTurn(this.turn) === 'him';
    const felt = trained(onHim ? raw : raw * NEIGHBOUR_SHARE);
    const queued = this.pending.reduce((s, p) => s + sessionGain(p.stink, save.tolerance), 0);
    const after = this.meter.meter + queued + sessionGain(felt, save.tolerance);
    const his = this.faintPredicted ? 'none' : answerFor(after, this.r, zone);
    // Luca's answer by his meter (outside the duel he lasts: no tap-out for him).
    const lucaAfter = this.lucaMeter.meter + sessionGain(raw, this.modes.rival ? this.modes.rivalTolerance : 'tough');
    let lucas = answerFor(lucaAfter, this.r, zone);
    if (!this.modes.rival && lucas === 'tapout') lucas = 'gag';
    const answer = onHim ? his : lucas;
    girl.gas = Math.max(0, girl.gas - HITS[zone].gas);
    girl.used += HITS[zone].gas;
    let reachAt: number;
    if (runIndex === 1 || (onHim && answer === 'tapout')) {
      const beat = this.part(`${onHim ? '' : 'luca.'}beat${BEAT_OF[answer]}`);
      this.player.play(beat, { kind, run: 1, answer, victim: onHim ? 'him' : 'luca' });
      const fartAt = Number(beat.meta.fartAt ?? 1.5);
      reachAt = this.clock + Number(beat.meta.reachAt ?? fartAt + 1.4);
      const bestBefore = this.rec.bestStink;
      this.rec = recordFart(this.rec, zone, kind, raw, runIndex, HITS[zone].gas, this.clock + fartAt);
      if (this.rec.bestStink > bestBefore) this.bestBeat = { part: beat, kind, answer };
      this.lastFartAt = this.clock + fartAt;
      this.beatAt = this.clock;
      this.faintBeat = onHim && answer === 'tapout';
      this.modes.noteAct();
    } else {
      const at = Math.max(this.clock + 0.25, this.lastFartAt + RUN_GAP);
      this.player.extraFart(at - this.clock, onHim ? undefined : 'girl2');
      this.rec = recordFart(this.rec, zone, kind, raw, runIndex, HITS[zone].gas, at);
      this.lastFartAt = at;
      reachAt = at + 1.2;
    }
    this.pending.push({ reachAt, stink: felt });
    // Luca's meter: all of a fart on him, a share of one on his neighbour.
    if (this.modes.rival) this.modes.rivalFart(raw, POSITION_STINK.floor_facesit, onHim, reachAt);
    else this.luca = addFart(this.luca, onHim ? raw * NEIGHBOUR_SHARE : raw, POSITION_STINK.floor_facesit, 'tough');
    this.hooks.onFart?.({ girl: girl.id, zone, kind, stink: raw, food: flavour });
    if (onHim && answer === 'tapout' && !this.faintPredicted) this.faintPredicted = true;
    if (this.modes.rivalGoing) game.toast(`${this.modes.rival!.name} is going down...`, 3);
    useSessionUi.setState({ lastHit: zone });
    if (startsRun(zone) && runIndex < MAX_RUN && !this.faintPredicted && !this.modes.rivalGoing && this.modes.allowsRun) {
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
    if (this.player.part?.meta.faintCutAt === undefined) {
      const tap = this.part(`beat${BEAT_OF.tapout}`);
      this.player.play(tap, { from: Math.max(0, Number(tap.meta.faintCutAt ?? 0) - FAINT_LEAD), silentFarts: true, kind: this.player.kind, answer: 'tapout' });
    }
  }

  private faintFrame(dt: number): void {
    const p = this.player;
    const meta = p.part?.meta ?? { duration: 0 };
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

  replayBest(): Promise<void> {
    const best = this.bestBeat;
    if (!best) return Promise.resolve();
    this.player.play(this.part(best.part.name), { from: 0.3, kind: best.kind, answer: best.answer, victim: best.part.name.startsWith('luca.') ? 'luca' : 'him' });
    return new Promise((done) => window.setTimeout(done, 5600));
  }

  /** He stopped it (engine/sessionCancel.ts): the gas spent and his meter, no card. */
  cancel(): void {
    if (this.phase === 'done') return;
    this.phase = 'done';
    const save = game.get().save;
    if (save) game.set({ save: cancelSession(save, this.meter.meter, this.girls.map((g) => ({ id: g.id, gasUsed: g.used }))) });
  }

  finish(outcome: 'fainted' | 'survived'): void {
    if (this.phase === 'done') return;
    this.phase = 'done';
    const save = game.get().save!;
    const applied = applySession(save, this.rec, outcome, this.meter.meter, this.girls.map((g) => ({ id: g.id, gasUsed: g.used })), this.modes.mode === 'faint');
    const duel = this.modes.duelResult(outcome, this.meter.meter);
    const result: SessionResult = { ...applied.result, mode: this.modes.mode, ...(duel ? { duel } : {}) };
    game.set({ save: applied.save });
    if (duel === 'won') game.toast(`${this.modes.rival!.name} passed out first. You win the duel.`, 4);
    useSessionUi.setState({ result, passedOut: false });
    this.publish(true);
    this.onDone?.(result);
  }

  private publish(force: boolean, dt = 0): void {
    this.uiT += dt;
    if (!force && this.uiT < 1 / 30) return;
    this.uiT = 0;
    const g = this.girls[this.turn]!;
    useSessionUi.setState({
      phase: this.phase,
      cursor: this.phase === 'aim' || this.phase === 'run' ? cursorAt(this.aimT, this.period()) : useSessionUi.getState().cursor,
      zones: zonesFor(g.gas, this.phase === 'run'),
      run: this.run,
      runLeft: this.phase === 'run' ? Math.max(0, 1 - this.phaseT / RUN_WINDOW) : 0,
      ring: Math.min(1, this.meter.sinceFart / RECOVER_AFTER),
      meter: this.meter.meter,
      gas: g.gas,
      farts: this.rec.farts,
      girl: g.id,
      girls: this.girls.map((x) => ({ id: x.id, gas: x.gas })),
      position: 'floor_facesit',
      pov: this.player.pov,
      povOff: false,
      breakLeft: 0,
      mode: this.modes.mode,
      rival: this.modes.rival ? { name: this.modes.rival.name, meter: this.modes.rival.meter.meter } : null,
      acts: null,
    });
  }
}
