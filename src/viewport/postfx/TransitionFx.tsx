// Camera-track transitions in the post stack (SPEC §26.1, C3), mounted only in the scene-camera view when the track
// has a crossfade or a whip. During a crossfade the other camera is rendered into a half-float target (same scene,
// same lens framing) just before the composer, and blended in by the rig's weight; a whip adds a horizontal streak.
// R1: the whip streak is off in High renders (real sub-frame motion blur); Draft/Standard video renders mount the
// pass too and streak any fast camera turn between frames (whip pans), along the turn (src/export/motionBlur.ts).
import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { HalfFloatType, PerspectiveCamera, WebGLRenderTarget } from 'three';
import { useDoc, useEditor } from '../../app/editorStore.ts';
import { playback } from '../../app/playback.ts';
import { sceneAtPlayhead } from '../../app/timelineActions.ts';
import { createPose } from '../../cameras/constraints.ts';
import { cameraFocalAt, cameraPoseAt } from '../views/cameraTargets.ts';
import { placeView } from '../views/CameraRig.tsx';
import { rotationStreak, viewTurn } from '../../export/motionBlur.ts';
import { activeRenderProfile } from '../../quality/index.ts';
import { useQuality } from '../lighting/quality.ts';
import { offlineFrame } from '../offline/renderState.ts';
import { CrossfadeEffect, DirectionalBlurEffect, transitionFx, WHIP_BLUR_UV } from './transitions.ts';
import { useTimedFrame } from '../perf/useTimedFrame.ts';
import { gpuTimer } from '../perf/gpuTimer.ts';

const otherPose = createPose();

// One viewport: the effects, the target and the second camera are shared module objects (created on first use; the
// target shrinks to 1×1 while unmounted).
let crossfade: { effect: CrossfadeEffect; target: WebGLRenderTarget; camera: PerspectiveCamera } | null = null;
const crossfadeParts = () => (crossfade ??= {
  effect: new CrossfadeEffect(),
  target: new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: true, stencilBuffer: true }),
  camera: new PerspectiveCamera(),
});
let whipBlur: DirectionalBlurEffect | null = null;
const whipBlurEffect = () => (whipBlur ??= new DirectionalBlurEffect());

/** True when the scene-camera view is on and a shot uses this transition. */
function useTrackUses(type: 'crossfade' | 'whip'): boolean {
  const sceneView = useEditor((s) => s.sceneView);
  const used = useDoc((s) => s.doc.timeline.cameraTrack.some((c) => c.transitionIn === type));
  return sceneView && used;
}

export function CrossfadeFx() {
  const enabled = useTrackUses('crossfade');
  return enabled ? <CrossfadePass /> : null;
}

function CrossfadePass() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);
  const { effect } = crossfadeParts();

  useEffect(() => {
    crossfadeParts().target.setSize(Math.max(1, Math.round(size.width * dpr)), Math.max(1, Math.round(size.height * dpr)));
  }, [size, dpr]);

  useEffect(() => () => {
    const parts = crossfadeParts();
    parts.effect.mix = 0;
    parts.target.setSize(1, 1);
  }, []);

  // After the rig (0.5), the camera effects (0.7) and (PERF3) the soft-tissue and subdivision passes (0.84, 0.85), so the
  // shadow maps it renders first are the ones the composer keeps (shadows once per frame); before the composer (1).
  useTimedFrame('crossfade', (state) => {
    const { effect, target, camera } = crossfadeParts();
    const id = transitionFx.otherCameraId;
    const entity = id ? sceneAtPlayhead().entities[id] : undefined;
    if (!id || entity?.kind !== 'camera' || transitionFx.mix <= 0.001) {
      effect.mix = 0;
      return;
    }
    const doc = sceneAtPlayhead();
    const t = playback.get().time;
    cameraPoseAt(entity, t, otherPose);
    placeView(camera, entity, doc, otherPose, cameraFocalAt(entity, otherPose, t), state.size.width, state.size.height);
    camera.layers.mask = state.camera.layers.mask;
    const previous = gl.getRenderTarget();
    gl.setRenderTarget(target);
    gpuTimer.push('crossfade');
    gl.clear();
    gl.render(scene, camera);
    gpuTimer.pop();
    gl.setRenderTarget(previous);
    effect.other = target.texture;
    effect.mix = transitionFx.mix;
  }, 0.87);

  return <primitive object={effect} dispose={null} />;
}

export function WhipBlurFx() {
  const whip = useTrackUses('whip');
  // R1: Draft/Standard renders (no sub-frame motion blur) streak fast camera turns.
  const streaks = useQuality((s) => (s.session ? s.session.motionBlurSamples === 0 : false));
  return whip || streaks ? <WhipBlurPass /> : null;
}

function WhipBlurPass() {
  useTimedFrame('post setup', ({ camera }) => {
    const effect = whipBlurEffect();
    const session = activeRenderProfile();
    // High renders blur the whip for real (sub-frame accumulation): no screen-space streak.
    let strength = session && session.motionBlurSamples > 0 ? 0 : transitionFx.blur * WHIP_BLUR_UV;
    let direction: [number, number] = [1, 0];
    const motion = offlineFrame.motion;
    if (motion && camera instanceof PerspectiveCamera) {
      const q = camera.quaternion;
      const now: [number, number, number, number] = [q.x, q.y, q.z, q.w];
      if (motion.prev) {
        const streak = rotationStreak(viewTurn(motion.prev, now), camera.fov, camera.aspect, motion.shutter);
        if (streak.strength > strength) {
          strength = streak.strength;
          direction = streak.direction;
        }
      }
      motion.prev = now;
    }
    effect.setDirection(direction[0], direction[1]);
    effect.strength = strength;
  }, 0.8);
  return <primitive object={whipBlurEffect()} dispose={null} />;
}
