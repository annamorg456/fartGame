// A session while it plays (docs/GAME_PLAN.md §7): the bar's cursor sweeps, a press is a hit (her gas sets the zones
// and what she can afford), each hit becomes a film beat a moment ahead of the playhead (scene/session.ts), a STRONG
// or DEADLY hit opens a quick second bar for a follow-up (runs of 2 to 3), the smell reaches him and his meter rises
// (core/stink.ts), a long pause lets it recover, and at 100 he faints: the tap-out, a cut to his face, a freeze-frame
// with a crash zoom and "PASSED OUT", her smirk, the result card. Out of gas before that: he survived.
import { create } from 'zustand';
import { playback } from '../../app/playback.ts';
import { docs } from '../../document/store.ts';
import { affordable, type BarZones, cursorAt, kindFor, MAX_RUN, outOfGas, periodFor, RUN_WINDOW, startsRun, zoneAt, zonesFor } from '../core/bar.ts';
import type { FartGirlId, SessionHooks } from '../core/contracts.ts';
import { povAllowed } from '../core/dress.ts';
import { rand, type Rand } from '../core/random.ts';
import { answerFor, applySession, emptyRecord, recordFart, type SessionRecord, type SessionResult } from '../core/session.ts';
import { addFart, FAINT_AT, fainted, freshMeter, HITS, type HitZone, meterGain, type MeterState, RECOVER_AFTER, stinkOf, tickMeter } from '../core/stink.ts';
import { FOODS } from '../data/foods.ts';
import type { GameKit } from '../kit/loadKit.ts';
import { writeFart } from '../session/fartWriter.ts';
import { editDoc } from './docEdit.ts';
import { input } from './input.ts';
import { holdCamera, loadScene, playFilm } from './scenes.ts';
import { game } from './store.ts';
import { addExpression } from './timelineWrite.ts';

type Live = InstanceType<GameKit['LiveSession']>;

export type BarPhase = 'setup' | 'aim' | 'run' | 'playing' | 'faint' | 'done';

export interface SessionUi {
  phase: BarPhase;
  cursor: number;
  zones: BarZones;
  /** 1 on the main bar; 2–3 on a run's quick bars. */
  run: number;
  /** 0–1 of the run window left. */
  runLeft: number;
  /** 0–1: the 8 s timing ring since the last fart reached him. */
  ring: number;
  lastHit: HitZone | null;
  meter: number;
  gas: number;
  farts: number;
  pov: boolean;
  passedOut: boolean;
  result: SessionResult | null;
  /** The girl whose turn it is (her name on the gas meter). */
  girl: FartGirlId;
}

export const useSessionUi = create<SessionUi>()(() => ({
  phase: 'setup', cursor: 0, zones: zonesFor(50), run: 1, runLeft: 0, ring: 0, lastHit: null, meter: 0, gas: 0, farts: 0, pov: false,
  passedOut: false, result: null, girl: 'sophie',
}));

/** How long after the setup shot the first bar comes (s), and how long a beat plays before the next bar. */
const SETUP = 2.6;
const BEAT_PLAYS = 4.6;
/** The follow-up fart of a run comes this long after the previous one (s). */
const RUN_GAP = 0.95;
const POSITION = 'faceSitSquat' as const;

interface Pending { reachAt: number; stink: number; zone: HitZone }

export class SessionRun {
  private readonly r: Rand;
  private meter: MeterState;
  private gas: number;
  private rec: SessionRecord = emptyRecord();
  private phase: BarPhase = 'setup';
  private phaseT = 0;
  private aimT = 0;
  private run = 1;
  private lastFartAt = 0;
  private pending: Pending[] = [];
  private faintPredicted = false;
  private faintAt = 0;
  private pov = false;
  private uiT = 0;
  onDone: ((result: SessionResult) => void) | null = null;

  constructor(private readonly live: Live, seed: number, private readonly girl: FartGirlId = 'sophie', private readonly hooks: SessionHooks = {}) {
    const save = game.get().save!;
    this.r = rand(seed);
    this.meter = freshMeter(save.meter);
    this.gas = save.girls[girl].gas;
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
    if (input.take('KeyV')) this.togglePov();
    // A long session: more timeline before the playhead reaches its end.
    if (this.phase !== 'done' && this.now > docs.store.getState().doc.timeline.duration - 60) this.live.extend(300);
    // The smell reaches him.
    const t = this.now;
    for (const p of [...this.pending]) {
      if (t < p.reachAt) continue;
      this.pending.splice(this.pending.indexOf(p), 1);
      this.meter = addFart(this.meter, p.stink, POSITION, save.tolerance);
    }
    // The fart that finishes him does (the prediction ignored the recovery while it came).
    if (this.faintPredicted && t >= this.faintAt) this.meter = { ...this.meter, meter: FAINT_AT };
    else if (this.phase !== 'faint' && this.phase !== 'done') this.meter = tickMeter(this.meter, dt);
    const pressed = input.take('Space') || input.take('Enter') || input.take('KeyF');
    switch (this.phase) {
      case 'setup':
        if (this.phaseT >= SETUP) this.toAim();
        break;
      case 'aim':
        this.aimT += dt;
        if (outOfGas(this.gas) && this.pending.length === 0) {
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
        else if (this.phaseT >= BEAT_PLAYS && this.pending.length === 0) this.toAim();
        break;
      case 'faint':
        this.faintFrame();
        break;
      case 'done':
        break;
    }
    this.publish(false, dt);
  }

  private period(): number {
    return periodFor(this.rec.farts) * (this.phase === 'run' ? 0.7 : 1);
  }

  private zoneNow(run: boolean): HitZone {
    return zoneAt(cursorAt(this.aimT, this.period()), zonesFor(this.gas, run));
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

  /** A press: the fart she can afford, its beat (or a run's follow-up), the meter it will bring. */
  private hit(pressedZone: HitZone, runIndex: number): void {
    const save = game.get().save!;
    const zone = affordable(pressedZone, this.gas);
    if (!zone) {
      this.finish('survived');
      return;
    }
    const flavour = save.girls[this.girl].flavour;
    const kind = runIndex > 1 ? (zone === 'deadly' || zone === 'strong' ? 'sputter' : 'puff') : kindFor(zone, flavour, this.r);
    const food = flavour ? FOODS[flavour].stink : 1;
    const stink = stinkOf(zone, POSITION, food, runIndex - 1);
    const queued = this.pending.reduce((s, p) => s + meterGain(p.stink, save.tolerance), 0);
    const after = this.meter.meter + queued + meterGain(stink, save.tolerance);
    const answer = this.faintPredicted ? 'none' : answerFor(after, this.r);
    this.gas = Math.max(0, this.gas - HITS[zone].gas);
    this.rec = recordFart(this.rec, zone, kind, stink, runIndex, HITS[zone].gas);
    let reachAt: number;
    if (runIndex === 1) {
      const at = this.now + this.live.lead;
      try {
        reachAt = this.live.beat(at, kind, answer).reachAt;
      } catch (error) {
        // A beat the kit could not write still counts (the meter rises when it would have reached him).
        console.error('session beat', error);
        reachAt = at + 1.4;
      }
      this.lastFartAt = at;
    } else {
      // A run's follow-up: a quick short one after the last (no new cuts; his answer to the first carries on).
      const at = Math.max(this.now + 0.25, this.lastFartAt + RUN_GAP);
      editDoc((d) => {
        writeFart(d, this.live.her.id, kind, at, this.r, 1);
        addExpression(d, this.live.her.id, 'expr_smirk', at + 0.3, 1.6, 0.7);
      });
      this.lastFartAt = at;
      reachAt = at + 1.2;
    }
    this.pending.push({ reachAt, stink, zone });
    this.hooks.onFart?.({ girl: this.girl, zone, kind, stink, food: flavour });
    if (answer === 'tapout' && !this.faintPredicted) {
      this.faintPredicted = true;
      this.faintAt = reachAt;
      // The faint lands on his face: a cut a moment after the tap-out starts.
      this.live.cutTo(this.live.shots.profileTight ?? this.live.shots.face, reachAt + 1.4);
    }
    useSessionUi.setState({ lastHit: zone });
    if (startsRun(zone) && runIndex < MAX_RUN && !this.faintPredicted) {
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
      if (this.pov) this.togglePov();
      playback.play();
    }
    if (t >= 8.2) this.finish('fainted');
  }

  private smirked = false;

  private finish(outcome: 'fainted' | 'survived'): void {
    if (this.phase === 'done') return;
    this.phase = 'done';
    const save = game.get().save!;
    const { save: next, result } = applySession(save, this.rec, outcome, this.meter.meter, [{ id: this.girl, gasUsed: this.rec.gasUsed }]);
    game.set({ save: next });
    useSessionUi.setState({ result, passedOut: false });
    this.onDone?.(result);
  }

  private togglePov(): void {
    const save = game.get().save;
    if (!save) return;
    if (!this.pov && !povAllowed(save.dress, 'session')) {
      game.toast('POV is off with Bare (the film cameras only).');
      return;
    }
    const pov = this.live.pov;
    if (!this.pov && !pov) {
      game.toast('No POV in this position (the film cameras only).');
      return;
    }
    this.pov = !this.pov;
    holdCamera(this.pov && pov ? pov.id : null, this.live.opening.id);
    useSessionUi.setState({ pov: this.pov });
  }

  private publish(force: boolean, dt = 0): void {
    this.uiT += dt;
    if (!force && this.uiT < 1 / 30) return;
    this.uiT = 0;
    const sinceFart = this.meter.sinceFart;
    useSessionUi.setState({
      phase: this.phase,
      cursor: this.phase === 'aim' || this.phase === 'run' ? cursorAt(this.aimT, this.period()) : useSessionUi.getState().cursor,
      zones: zonesFor(this.gas, this.phase === 'run'),
      run: this.run,
      runLeft: this.phase === 'run' ? Math.max(0, 1 - this.phaseT / RUN_WINDOW) : 0,
      ring: Math.min(1, sinceFart / RECOVER_AFTER),
      meter: this.meter.meter,
      gas: this.gas,
      farts: this.rec.farts,
    });
  }
}
