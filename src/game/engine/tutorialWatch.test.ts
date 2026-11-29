import { PerspectiveCamera, Vector3 } from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import { usePauseUi } from '../world/pauseUi.ts';
import { IDLE_CLIP, SNEAK_CLIP } from '../world/player.ts';
import { useSessionUi } from '../world/sessionUi.ts';
import { game } from '../world/store.ts';
import type { LeanRoam } from './roam.ts';
import { MARKER_REACH, screenPoint, TutorialWatch } from './tutorialWatch.ts';

/** The parts of free roam the watch reads (camera look, his place and clip). */
function fakeRoam(): LeanRoam {
  // A structural stand-in: the watch reads only these fields of free roam.
  return { camera: { yaw: 0, pitch: 0.22, povPitch: -0.08 }, player: { x: 0, z: 0, clip: IDLE_CLIP } } as unknown as LeanRoam;
}

const CANVAS = { clientWidth: 1280, clientHeight: 720 } as HTMLCanvasElement;

function camera(): PerspectiveCamera {
  const cam = new PerspectiveCamera(60, 1280 / 720, 0.05, 100);
  cam.position.set(0, 1.6, 0);
  cam.lookAt(0, 1.6, -5);
  cam.updateMatrixWorld(true);
  return cam;
}

beforeEach(() => {
  game.set({ phase: 'roam', paused: false, dialog: null, prompt: null, fridgeOpen: false, carrying: null, fast: false, camMode: 'third', save: null });
  useSessionUi.setState({ phase: 'setup', farts: 0, passedOut: false, result: null });
});

describe('the tutorial watch', () => {
  it('adds up mouse look from the camera, never from a paused world', () => {
    const roam = fakeRoam();
    const w = new TutorialWatch();
    w.read(0.016, roam, null);
    roam.camera.yaw = 0.5;
    roam.camera.pitch = 0.32;
    expect(w.read(0.016, roam, null).looked).toBeCloseTo(0.6);
    game.set({ paused: true });
    roam.camera.yaw = 2;
    expect(w.read(0.016, roam, null).looked).toBeCloseTo(0.6);
  });

  it('counts sneaking and fast-forward seconds, and knows when he stands at the marker', () => {
    const roam = fakeRoam();
    const w = new TutorialWatch();
    roam.player.clip = SNEAK_CLIP;
    game.set({ fast: true });
    w.read(0.5, roam, null);
    const c = w.read(0.5, roam, { x: MARKER_REACH / 2, z: 0 });
    expect(c.sneaked).toBeCloseTo(1);
    expect(c.fastSeconds).toBeCloseTo(1);
    expect(c.atMarker).toBe(true);
    expect(w.read(0.016, roam, { x: 3, z: 0 }).atMarker).toBe(false);
  });

  it('counts each talk, storm, cut scene, session and quick bar once (rising edges)', () => {
    const roam = fakeRoam();
    const w = new TutorialWatch();
    const dialog = { speaker: 'Sophie', text: 'Hi', choices: [], onPick: () => undefined };
    game.set({ dialog });
    w.read(0.016, roam, null);
    w.read(0.016, roam, null);
    game.set({ dialog: null, prompt: { kind: 'sniff', label: 'Sniff', until: Infinity } });
    w.read(0.016, roam, null);
    let c = w.read(0.016, roam, null);
    expect(c.talks).toBe(1);
    expect(c.storms).toBe(1);
    expect(c.sniffPrompt).toBe(true);
    game.set({ prompt: null, phase: 'cutscene' });
    w.read(0.016, roam, null);
    game.set({ dialog });
    c = w.read(0.016, roam, null);
    expect(c.cutscenes).toBe(1);
    expect(c.wantMore).toBe(true);
    // The question in the cut scene is not a talk.
    expect(c.talks).toBe(1);
    game.set({ dialog: null, phase: 'session' });
    useSessionUi.setState({ phase: 'run', farts: 1 });
    w.read(0.016, roam, null);
    useSessionUi.setState({ phase: 'playing', farts: 2 });
    c = w.read(0.016, roam, null);
    expect(c.sessions).toBe(1);
    expect(c.runBars).toBe(1);
    expect(c.farts).toBe(2);
    useSessionUi.setState({ passedOut: true });
    w.read(0.016, roam, null);
    useSessionUi.setState({ passedOut: false });
    expect(w.read(0.016, roam, null).passedOut).toBe(true);
  });

  it('counts POV switches and the Esc menu opening from its own start', () => {
    const roam = fakeRoam();
    usePauseUi.setState({ opened: 4, open: false });
    const w = new TutorialWatch();
    game.set({ camMode: 'pov' });
    w.read(0.016, roam, null);
    game.set({ camMode: 'third' });
    w.read(0.016, roam, null);
    usePauseUi.setState({ opened: 5, open: true });
    const c = w.read(0.016, roam, null);
    expect(c.povs).toBe(1);
    expect(c.menus).toBe(1);
    expect(c.menuOpen).toBe(true);
  });
});

describe('a world point on screen', () => {
  it('puts a point straight ahead in the middle of the view', () => {
    const s = screenPoint(new Vector3(0, 1.6, -5), camera(), CANVAS);
    expect(s.visible).toBe(true);
    expect(s.x).toBeCloseTo(640, -1);
    expect(s.y).toBeCloseTo(360, -1);
  });

  it('marks a point off to the side as not visible, on that side', () => {
    const s = screenPoint(new Vector3(-50, 1.6, -5), camera(), CANVAS);
    expect(s.visible).toBe(false);
    expect(s.x).toBeLessThan(0);
  });

  it('sends a point behind him to the side he should turn to, at mid height', () => {
    const left = screenPoint(new Vector3(-1, 0.2, 4), camera(), CANVAS);
    expect(left.visible).toBe(false);
    expect(left.x).toBeLessThan(0);
    expect(left.y).toBe(360);
    const right = screenPoint(new Vector3(1, 3, 4), camera(), CANVAS);
    expect(right.x).toBeGreaterThan(1280);
    expect(right.y).toBe(360);
  });
});
