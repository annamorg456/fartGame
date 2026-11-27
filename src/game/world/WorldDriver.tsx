// Runs the game's world inside the canvas: after the characters have posed (priority -1) and before the frame is
// drawn, free roam moves him and the camera. While a session or a cut scene plays, the scene-camera rig owns the view.
import { useFrame, useThree } from '@react-three/fiber';
import { lazy, Suspense, useEffect } from 'react';
import { PerspectiveCamera } from 'three';
import { requestPointerLock } from './input.ts';
import { roamFrame } from './roam.ts';
import { game } from './store.ts';

// Dev only: frame capture for the smoke check.
const DevCapture = import.meta.env.DEV ? lazy(() => import('../dev/capture.tsx').then((m) => ({ default: m.DevCapture }))) : null;

export function WorldDriver() {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    const el = gl.domElement;
    const onClick = (): void => {
      if (game.get().phase === 'roam' && !game.get().dialog) requestPointerLock(el);
    };
    el.addEventListener('click', onClick);
    return () => el.removeEventListener('click', onClick);
  }, [gl]);
  useFrame((state, dt) => {
    if (state.camera instanceof PerspectiveCamera) roamFrame(state.camera, dt);
  }, -0.5);
  return DevCapture ? <Suspense fallback={null}><DevCapture /></Suspense> : null;
}
