// What the tutorial reads from the lean world every frame (docs/work/W2-tutorial.md): the counters its beats wait on
// (core/tutorialSteps.ts), kept here from the game store, free roam, the session's screen state and the Esc menu; and
// where a world point is on screen for the coach's arrow. No React.
import { type PerspectiveCamera, Vector3 } from 'three';
import { type TutorialCounters, zeroCounters } from '../core/tutorialSteps.ts';
import { usePauseUi } from '../world/pauseUi.ts';
import { SNEAK_CLIP, turnDelta } from '../world/player.ts';
import { useSessionUi } from '../world/sessionUi.ts';
import { game } from '../world/store.ts';
import type { ScreenPoint } from '../world/tutorialUi.ts';
import type { LeanRoam } from './roam.ts';

/** How close to the marker counts as there (m). */
export const MARKER_REACH = 0.65;

export class TutorialWatch {
  readonly c: TutorialCounters = zeroCounters();
  private lastCam: { yaw: number; pitch: number; povPitch: number } | null = null;
  private lastPhase = 'roam';
  private readonly menuBase = usePauseUi.getState().opened;

  /** One frame: the counters from the world now (`marker`: the floor marker's spot, or null when it is hidden). */
  read(dt: number, roam: LeanRoam | null, marker: { x: number; z: number } | null): TutorialCounters {
    const g = game.get();
    const c = this.c;
    c.phase = g.phase;
    const live = !g.paused && g.phase === 'roam' && !!roam;
    if (live && roam) {
      const cam = roam.camera;
      const last = this.lastCam;
      if (last) c.looked += Math.abs(turnDelta(last.yaw, cam.yaw)) + Math.abs(cam.pitch - last.pitch) + Math.abs(cam.povPitch - last.povPitch);
      this.lastCam = { yaw: cam.yaw, pitch: cam.pitch, povPitch: cam.povPitch };
      if (roam.player.clip === SNEAK_CLIP) c.sneaked += dt;
      if (g.fast) c.fastSeconds += dt;
    } else this.lastCam = null;
    c.atMarker = !!marker && !!roam && g.phase === 'roam' && Math.hypot(roam.player.x - marker.x, roam.player.z - marker.z) < MARKER_REACH;
    if (g.camMode === 'pov' && c.camMode !== 'pov') c.povs++;
    c.camMode = g.camMode;
    const use = g.prompt?.kind === 'use' ? g.prompt.label : '';
    c.nearFridge = use === 'Open the fridge';
    c.nearSophie = use.endsWith('Sophie');
    c.fridgeOpen = g.fridgeOpen;
    c.carrying = !!g.carrying;
    c.fed = g.save?.stats.fed ?? 0;
    const dialog = !!g.dialog;
    if (dialog && !c.dialog && g.phase === 'roam') c.talks++;
    c.dialog = dialog;
    // Random farts are off in the tutorial: a Sniff prompt in free roam is the storm at the end of a talk.
    const sniff = g.prompt?.kind === 'sniff';
    if (sniff && !c.sniffPrompt) c.storms++;
    c.sniffPrompt = sniff;
    if (g.phase === 'cutscene' && this.lastPhase !== 'cutscene') c.cutscenes++;
    if (g.phase === 'session' && this.lastPhase !== 'session') c.sessions++;
    this.lastPhase = g.phase;
    c.wantMore = dialog && g.phase === 'cutscene';
    const inSession = g.phase === 'session' || g.phase === 'result';
    const ui = useSessionUi.getState();
    const bar = inSession ? ui.phase : null;
    if (bar === 'run' && c.barPhase !== 'run') c.runBars++;
    c.barPhase = bar;
    if (inSession) {
      c.farts = Math.max(c.farts, ui.farts);
      if (ui.passedOut) c.passedOut = true;
      if (ui.result) c.fainted = ui.result.outcome === 'fainted';
    }
    const pause = usePauseUi.getState();
    c.menus = pause.opened - this.menuBase;
    c.menuOpen = pause.open;
    return { ...c };
  }

  ack(): void {
    this.c.acks++;
  }
}

const tmp = new Vector3();
const inView = new Vector3();

/** `p` on screen (CSS px of the canvas), `visible` false when behind the camera or outside the view. */
export function screenPoint(p: Vector3, camera: PerspectiveCamera, canvas: HTMLCanvasElement): ScreenPoint {
  const w = canvas.clientWidth || window.innerWidth;
  const h = canvas.clientHeight || window.innerHeight;
  inView.copy(p).applyMatrix4(camera.matrixWorldInverse);
  // Behind the camera: far to the side he should turn to, at mid height (its edge arrow then sits on the left or right
  // edge, never down on the bottom one, which says nothing about where to turn).
  if (inView.z > -0.05) return { x: inView.x < 0 ? -10 * w : 11 * w, y: Math.round(h / 2), visible: false };
  tmp.copy(p).project(camera);
  const x = ((tmp.x + 1) / 2) * w;
  const y = ((1 - tmp.y) / 2) * h;
  const visible = x >= 0 && x <= w && y >= 0 && y <= h;
  return { x: Math.round(x), y: Math.round(y), visible };
}
