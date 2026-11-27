// Runs the game's world inside the canvas, after the characters have posed (priority -1) and before the frame is
// drawn: free roam moves him, Sophie and the camera and handles E and F; the creator turns its preview camera; a cut
// scene watches for its end; a session runs its bar (the scene-camera rig owns the view in both).
import { useFrame, useThree } from '@react-three/fiber';
import { lazy, Suspense, useEffect } from 'react';
import { PerspectiveCamera } from 'three';
import { setFrameHold } from '../../viewport/frames/activity.ts';
import { creatorFrame } from './creator.ts';
import { cutsceneFrame } from './cutscene.ts';
import { input, requestPointerLock } from './input.ts';
import { interactFrame } from './interact.ts';
import { roamFrame } from './roam.ts';
import { sessionFrame } from './sessionFlow.ts';
import { game } from './store.ts';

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
    if (phase === 'roam') {
      roamFrame(cam, dt);
      interactFrame();
    } else if (phase === 'creator') creatorFrame(cam);
    else if (phase === 'cutscene') cutsceneFrame();
    else if (phase === 'session') sessionFrame(Math.min(dt, 0.1));
    input.endFrame();
  }, -0.5);
  return DevCapture ? <Suspense fallback={null}><DevCapture /></Suspense> : null;
}
