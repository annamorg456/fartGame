// The guided tutorial on the lean runtime (docs/work/W2-tutorial.md; the user, 2026-11-29: "create the tutorials, so it
// points of what to press, and after that it resets and creates the new world"). It plays free roam on a throwaway save
// (core/tutorialSave.ts; world/store.ts `tutorial`: never written), with his look and dress level from the creator, and
// walks the beats of core/tutorialSteps.ts: each beat is staged here (the floor marker, Sophie on the couch, her food
// digested at once, her gas for the storm and for "want more?", the Sniff prompt held until F, random farts off) and
// waits on the counters of tutorialWatch.ts; the coach on screen (ui/TutorialCoach.tsx) reads world/tutorialUi.ts.
// Skip tutorial or the last beat shows the end card; "Start your game" throws the tutorial's world away and starts a
// brand new game from the creator's choices (a new save, day 1, 08:00). The talk, the Sniff cut scene and the session
// are played by their own code (world/talk.ts, flow.ts), called only through their public functions.
import { Vector3 } from 'three';
import { dayOf } from '../core/clock.ts';
import { withGirl } from '../core/gas.ts';
import { TOLERANCES } from '../core/stink.ts';
import {
  atLeast, digestNow, freshSave, type NewGameChoice, SESSION_GAS_FORCED, SESSION_MOOD_FORCED, STORM_GAS_FORCED, tutorialSave,
} from '../core/tutorialSave.ts';
import { markerSpot } from '../core/tutorialPlace.ts';
import {
  type BeatId, beatOf, beatText, finished, startState, STEP_TITLES, stepState, type TutorialCounters, type TutorialState, TUTORIAL_STEPS,
} from '../core/tutorialSteps.ts';
import type { SaveState } from '../core/types.ts';
import { GIRLS } from '../data/girls.ts';
import { closePause } from '../world/pauseUi.ts';
import { loadSlot, writeSlot } from '../world/saveSlot.ts';
import { game } from '../world/store.ts';
import { forgetTalks } from '../world/talk.ts';
import { type CoachView, setTutorialActions, type TutorialCard, useTutorialUi } from '../world/tutorialUi.ts';
import { abortSession, endSession, enterRoam, leaveRoam, roamNow, sessionNow, startSession } from './flow.ts';
import { FloorMarker } from './marker.ts';
import type { LeanRoam } from './roam.ts';
import { screenPoint, TutorialWatch } from './tutorialWatch.ts';
import { type FrameHook, leanWorld } from './world.ts';

/** Where he stands to use the fridge (the marker of step 4), and the fridge's middle (the arrow). */
const FRIDGE_FRONT = { x: -7.0, z: -3.55 };
const FRIDGE_POINT = new Vector3(-7.42, 1.35, -4.25);
/** A fallback spot for the walk marker (the living room, clear floor east of the coffee table). */
const WALK_FALLBACK = { x: -3.1, z: 3.6 };
/** Seconds the gas bar takes to fill after the food (her food digests at once, visibly). */
const FILL_SECONDS = 1.8;
const DRESS_LABEL = { dressed: 'Dressed', underwear: 'Underwear', bare: 'Bare' } as const;

let run: TutorialRun | null = null;

export const tutorialRunning = (): boolean => run !== null;

class TutorialRun {
  private state: TutorialState;
  private readonly watch = new TutorialWatch();
  private readonly marker = new FloorMarker();
  private readonly hook: FrameHook;
  private fill: { from: number; to: number; t: number } | null = null;
  private carded = false;
  private settling = false;
  private last: CoachView | null = null;
  private readonly tmp = new Vector3();

  constructor(private readonly choice: NewGameChoice, private readonly saved: SaveState | null) {
    this.state = startState(this.watch.read(0, roamNow(), null));
    const w = leanWorld()!;
    this.marker.addTo(w.scene);
    this.hook = (dt) => this.frame(dt);
    w.hooks.add(this.hook);
    setTutorialActions({
      next: () => this.next(),
      skip: () => this.showCard('skipped'),
      resume: () => this.resume(),
      startGame: () => void this.leave(true),
      toTitle: () => void this.leave(false),
    });
    useTutorialUi.setState({ active: true, card: null, coach: null, point: null });
    this.enter(beatOf(this.state)?.id ?? null);
  }

  private frame(dt: number): void {
    if (this.carded) return;
    const roam = roamNow();
    const c = this.watch.read(dt, roam, this.marker.visible ? this.marker.mesh.position : null);
    const before = this.state.index;
    this.state = stepState(this.state, c);
    if (this.state.index !== before) this.enter(beatOf(this.state)?.id ?? null);
    if (finished(this.state)) {
      this.showCard('done');
      return;
    }
    if (!game.get().paused) this.stage(dt, c, roam);
    this.marker.update(dt);
    this.publish(c);
  }

  /** A beat begins: what it needs in the world. */
  private enter(id: BeatId | null): void {
    const roam = roamNow();
    switch (id) {
      case 'walk': {
        const nav = leanWorld()?.house?.nav;
        const p = roam ? { x: roam.player.x, z: roam.player.z } : WALK_FALLBACK;
        const spot = roam && nav ? markerSpot(p, roam.camera.yaw, nav, [{ x: roam.sophie.x, z: roam.sophie.z }]) : null;
        this.marker.place(spot ?? WALK_FALLBACK);
        break;
      }
      case 'to_fridge':
        this.marker.place(FRIDGE_FRONT);
        break;
      case 'gas_bar': {
        // Her food digests at once: the gas bar fills over a moment to what the food brings (and what her storm needs).
        const save = game.get().save;
        if (!save) break;
        const her = save.girls.sophie;
        const digested = digestNow(her);
        this.fill = { from: her.gas, to: Math.max(digested.gas, STORM_GAS_FORCED), t: 0 };
        game.patchSave((s) => withGirl(s, 'sophie', (g) => ({ ...digestNow(g), gas: g.gas })));
        break;
      }
      case 'talk':
        this.finishFill();
        break;
      default:
        break;
    }
    // The marker shows where to walk (and stays at the fridge while he opens it); gone for every other beat.
    if (id !== 'walk' && id !== 'to_fridge' && id !== 'open_fridge') this.marker.place(null);
  }

  /** Every frame of a beat: what must stay true (her gas, the question asked again). */
  private stage(dt: number, c: TutorialCounters, roam: LeanRoam | null): void {
    const id = beatOf(this.state)?.id;
    if (this.fill) {
      this.fill.t += dt;
      const k = Math.min(1, this.fill.t / FILL_SECONDS);
      const gas = this.fill.from + (this.fill.to - this.fill.from) * (1 - (1 - k) * (1 - k));
      game.patchSave((s) => withGirl(s, 'sophie', (g) => ({ ...g, gas })));
      if (k >= 1) this.fill = null;
    }
    if (id === 'talk' || id === 'answer') {
      if (!this.fill) game.patchSave((s) => (s.girls.sophie.gas >= STORM_GAS_FORCED ? s : withGirl(s, 'sophie', (g) => atLeast(g, STORM_GAS_FORCED))));
    } else if (id === 'sniff' || id === 'watch' || (id === 'want_more' && c.sessions === 0)) {
      // "Want more?" is asked after the Sniff when she has gas and a good mood; the session then has gas to finish him.
      const her = game.get().save?.girls.sophie;
      if (her && (her.gas < SESSION_GAS_FORCED || her.mood < SESSION_MOOD_FORCED)) {
        game.patchSave((s) => withGirl(s, 'sophie', (g) => atLeast(g, SESSION_GAS_FORCED, SESSION_MOOD_FORCED)));
      }
      // He said "Not now" (or the question never came): she asks once more, with only yes.
      if (id === 'want_more' && c.phase === 'roam' && !c.dialog && roam) this.askAgain();
    }
  }

  private finishFill(): void {
    if (!this.fill) return;
    const to = this.fill.to;
    this.fill = null;
    game.patchSave((s) => withGirl(s, 'sophie', (g) => ({ ...g, gas: to })));
  }

  private askAgain(): void {
    game.set({
      dialog: {
        speaker: 'Sophie',
        text: 'Don\'t go shy on me now. Lie down.',
        choices: [{ id: 'yes', label: 'Okay. Lie me down.' }],
        onPick: () => void startSession({ situation: 'want_more', position: 'floor_facesit', girls: ['sophie'] }),
      },
    });
  }

  /** The coach card and the world point, into the screen state (only when something changed). */
  private publish(c: TutorialCounters): void {
    const beat = beatOf(this.state);
    if (!beat) return;
    const progress = beat.progress ? Math.round(beat.progress(c, this.state.at) * 50) / 50 : null;
    const view: CoachView = {
      beat: beat.id, step: beat.step, of: TUTORIAL_STEPS, title: STEP_TITLES[beat.step - 1] ?? '', text: beatText(beat, c),
      keys: beat.keys, target: beat.target, next: !!beat.next, progress,
    };
    const l = this.last;
    if (!l || l.beat !== view.beat || l.text !== view.text || l.progress !== view.progress) {
      this.last = view;
      useTutorialUi.setState({ coach: view });
    }
    const point = this.worldPoint(beat.target);
    if (point !== useTutorialUi.getState().point) useTutorialUi.setState({ point });
  }

  private worldPoint(target: CoachView['target']): ReturnType<typeof screenPoint> | null {
    const w = leanWorld();
    if (!w || target.kind !== 'world' || game.get().phase !== 'roam') return null;
    let p: Vector3 | null = null;
    if (target.id === 'marker' && this.marker.visible) p = this.marker.point(this.tmp);
    else if (target.id === 'fridge') p = this.tmp.copy(FRIDGE_POINT);
    else if (target.id === 'sophie' && w.sophie) {
      p = w.sophie.eyePosition(this.tmp);
      if (p) p.y += 0.32;
    }
    if (!p) return null;
    const s = screenPoint(p, w.camera, w.renderer.canvas);
    const prev = useTutorialUi.getState().point;
    return prev && prev.x === s.x && prev.y === s.y && prev.visible === s.visible ? prev : s;
  }

  private next(): void {
    if (beatOf(this.state)?.next) this.watch.ack();
  }

  /** The end card (the last beat done, or Skip): the world holds behind it. */
  private showCard(kind: TutorialCard['kind']): void {
    if (this.carded || this.settling) return;
    this.carded = true;
    closePause();
    const s = this.saved;
    const replaces = s ? `${s.him.name || 'You'}, day ${dayOf(s.time)}` : null;
    const choice = `${TOLERANCES[this.choice.tolerance].label}, ${DRESS_LABEL[this.choice.dress]}`;
    useTutorialUi.setState({ card: { kind, replaces, choice }, coach: null, point: null });
    this.last = null;
    const phase = game.get().phase;
    if (phase === 'roam' || phase === 'session') game.set({ paused: true });
    if (document.pointerLockElement) document.exitPointerLock();
  }

  /** Back to the tutorial from the Skip card. */
  private resume(): void {
    if (!this.carded || this.settling || finished(this.state)) return;
    this.carded = false;
    useTutorialUi.setState({ card: null });
    game.set({ paused: false });
  }

  /** Ends the tutorial: its world is thrown away; a brand new game (or the title). */
  private async leave(play: boolean): Promise<void> {
    if (this.settling) return;
    this.settling = true;
    await settle();
    this.teardown();
    game.set({ tutorial: false, fast: false, paused: false, dialog: null, prompt: null, carrying: null, fridgeOpen: false });
    forgetTalks();
    leanWorld()?.clouds.clear();
    if (!play) {
      leaveRoam();
      game.set({ phase: 'title', save: null });
      return;
    }
    const fresh = freshSave(this.choice, (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0);
    await writeSlot(fresh);
    await enterRoam(fresh);
  }

  private teardown(): void {
    const w = leanWorld();
    w?.hooks.delete(this.hook);
    this.marker.dispose();
    const roam = roamNow();
    if (roam) {
      roam.calm = false;
      roam.holdSniff = false;
    }
    setTutorialActions(null);
    useTutorialUi.setState({ active: false, coach: null, point: null, card: null, forTutorial: false });
    run = null;
  }
}

const until = async (ok: () => boolean, ms: number): Promise<void> => {
  const end = performance.now() + ms;
  while (!ok() && performance.now() < end) await new Promise((r) => window.setTimeout(r, 50));
};

/** Lets a running scene finish its way back to free roam: a session is dropped, a cut scene plays out. */
async function settle(): Promise<void> {
  game.set({ paused: false });
  if (game.get().phase === 'cutscene') await until(() => game.get().phase !== 'cutscene' || !!game.get().dialog, 15_000);
  // "Want more?" after the cut scene: no (back to free roam).
  const d = game.get().dialog;
  if (d && game.get().phase === 'cutscene') {
    game.set({ dialog: null });
    d.onPick(d.choices.find((ch) => ch.id === 'no')?.id ?? d.choices[d.choices.length - 1]!.id);
  }
  const phase = game.get().phase;
  if (sessionNow() && phase === 'session') abortSession();
  else if (sessionNow() && phase === 'result') endSession();
  if (phase === 'session' || phase === 'result' || phase === 'cutscene') await until(() => game.get().phase === 'roam', 20_000);
}

/** Starts the tutorial with the creator's choices (his look and dress level; Glass nose for its session). */
export async function startTutorial(choice: NewGameChoice): Promise<void> {
  if (run) return;
  const saved = await loadSlot();
  const save = tutorialSave(choice, GIRLS.sophie.taste, (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0);
  forgetTalks();
  game.set({ tutorial: true, freePlay: false, paused: false });
  useTutorialUi.setState({ active: true, asking: false, card: null, coach: null, point: null });
  await enterRoam(save);
  const roam = roamNow();
  if (!roam || game.get().phase !== 'roam' || !game.get().tutorial) {
    game.set({ tutorial: false });
    useTutorialUi.setState({ active: false });
    return;
  }
  roam.calm = true;
  roam.holdSniff = true;
  // Sophie on the couch for the whole tutorial: the fridge in the kitchen, then back to her in the living room.
  roam.sophie.place('tv', save.time, 24 * 60);
  run = new TutorialRun(choice, saved);
}
