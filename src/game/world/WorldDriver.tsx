// Runs the game's world inside the canvas, after the characters have posed (priority -1) and before the frame is
// drawn: free roam moves him, Sophie and the camera and handles E and F; the creator turns its preview camera; a cut
// scene watches for its end; a session runs its bar (the scene-camera rig owns the view in both).
import { useFrame, useThree } from '@react-three/fiber';
import { lazy, Suspense, useEffect } from 'react';
import { PerspectiveCamera } from 'three';
import { setFrameHold } from '../../viewport/frames/activity.ts';
import { creatorFrame } from './creator.ts';
import { cutsceneFrame } from './cutscene.ts';
import { sleep } from './dayEnd.ts';
import { input, requestPointerLock } from './input.ts';
import { interactFrame, setSleepHook } from './interact.ts';
import { releaseLensHides, roamFrame, roamWorld } from './roam.ts';
import { timeOfDay } from '../core/clock.ts';
import { currentSceneFocus } from './houseLights.ts';
import { sessionFrame } from './sessionFlow.ts';
import { game } from './store.ts';

// E on the bed (lane LB's day end).
setSleepHook(() => void sleep());

// Dev only: frame capture for the smoke check.
const DevCapture = import.meta.env.DEV ? lazy(() => import('../dev/capture.tsx').then((m) => ({ default: m.DevCapture }))) : null;

export function WorldDriver() {
  const gl = useThree((s) => s.gl);
  // A game draws every frame (the studio's loop draws on demand; a paused playhead, the faint's freeze, would stop
  // the world's own frame logic).
  useEffect(() => {
    setFrameHold('game', true);
    return () => setFrameHold('game', false);
  }, []);
  useEffect(() => {
    const el = gl.domElement;
    const onClick = (): void => {
      if (game.get().phase === 'roam' && !game.get().dialog && !game.get().fridgeOpen) requestPointerLock(el);
    };
    el.addEventListener('click', onClick);
    return () => el.removeEventListener('click', onClick);
  }, [gl]);
  useFrame((state, dt) => {
    const cam = state.camera;
    if (!(cam instanceof PerspectiveCamera)) return;
    const phase = game.get().phase;
    // The pause menu (or a request screen, the phone) holds the world: nothing moves, no keys reach it.
    if (game.get().paused) {
      input.mouse();
      input.endFrame();
      return;
    }
    if (phase === 'roam') {
      roamFrame(cam, dt);
      interactFrame();
    } else {
      releaseLensHides();
      // Mouse look gathered while a scene played would swing the roam camera on the first frame back.
      input.mouse();
    }
    if (phase === 'creator') creatorFrame(cam);
    else if (phase === 'cutscene') cutsceneFrame();
    else if (phase === 'session') sessionFrame(Math.min(dt, 0.1));
    // The house's lights follow the camera's room in cut scenes and sessions too (world/houseLights.ts).
    if (phase === 'cutscene' || phase === 'session' || phase === 'result') {
      const w = roamWorld();
      const save = game.get().save;
      const focus = currentSceneFocus() ?? { x: cam.position.x, z: cam.position.z };
      if (w && save) w.lights.frame(Math.min(dt, 0.1), timeOfDay(save.time), focus);
    }
    input.endFrame();
  }, -0.5);
  return DevCapture ? <Suspense fallback={null}><DevCapture /></Suspense> : null;
}
