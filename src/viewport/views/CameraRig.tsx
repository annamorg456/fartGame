// Look-through camera rig (C1, SPEC §25.2). Every frame (after characters and attachments, before the post stack
// renders) it sets the scene clock for the camera views, records the follow targets, and, while looking through a
// camera, puts the viewport camera at that camera's resolved pose with its lens: the field of view is widened so the
// camera's frame (the safe frame, letterboxed to its aspect) shows exactly the camera's view. Entering saves the
// editor view and exiting restores it. "Set view to camera" requests move the editor view to a camera's pose.
// C3: in the scene-camera view the rig follows the camera track (switching `lookThrough` at the cuts) and plays the
// transitions: whip (a fast yaw into and out of the cut, plus blur), zoom (a focal punch) and crossfade (the other
// camera for the TransitionFx blend); a freeze frame's crash zoom multiplies the focal in any camera view.
// PERF3 (SPEC §45.3): with the profile's frameScissor (the editor) it records the camera frame, so the scene render
// shades only the frame (postfx/frameScissor.ts).
import { useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { sceneCameraAt } from '../../app/cameraActions.ts';
import { editor, useEditor } from '../../app/editorStore.ts';
import { playback } from '../../app/playback.ts';
import { sceneAtPlayhead } from '../../app/timelineActions.ts';
import { type CameraPose, createPose } from '../../cameras/constraints.ts';
import { crossfadeOther, shotAt, whipAt, zoomPunchAt } from '../../cameras/cuts.ts';
import { aspectRatio, fieldOfView, frameRect, viewportFovDeg } from '../../cameras/model.ts';
import { freezeZoomAt, timeMapOf } from '../../cameras/timeRemap.ts';
import type { CameraEntity, SceneDoc } from '../../document/types.ts';
import { type SavedView, viewState } from '../objects.ts';
import { clearTransitionFx, transitionFx } from '../postfx/transitions.ts';
import { cameraClock, cameraFocalAt, cameraPoseAt, recordFollowTargets, sceneTargets } from './cameraTargets.ts';
import { useTimedFrame } from '../perf/useTimedFrame.ts';
import { currentQualitySettings } from '../lighting/quality.ts';
import { frameScissor } from '../postfx/frameScissor.ts';

interface OrbitLike {
  target: Vector3;
  update: () => void;
}

/** The pose the viewport shows while looking through a camera (read by the camera post effects). */
export const lookThroughPose = createPose();
/** The focal length the viewport shows while looking through (C2: dolly zoom resolves it every frame). */
export const lookThroughLens = { focalMm: 35 };
const forward = new Vector3();
const UP = new Vector3(0, 1, 0);
const yaw = new Quaternion();

/**
 * Puts a viewport camera at a resolved camera pose with its lens (the letterboxed frame of the camera's aspect shows
 * exactly the camera's view). Shared with the crossfade's second camera.
 */
export function placeView(view: PerspectiveCamera, entity: CameraEntity, doc: SceneDoc, pose: CameraPose, focalMm: number,
  width: number, height: number): void {
  view.position.copy(pose.position);
  view.quaternion.copy(pose.quaternion);
  const ratio = aspectRatio(entity.aspect, doc.render);
  const frame = frameRect(width, height, ratio);
  const fov = viewportFovDeg(fieldOfView(focalMm, ratio).vertical, frame.height, height);
  if (view.fov !== fov || view.near !== entity.near || view.far !== entity.far || view.aspect !== width / height) {
    view.fov = fov;
    view.near = entity.near;
    view.far = entity.far;
    view.aspect = width / height;
    view.updateProjectionMatrix();
  }
  view.updateMatrixWorld();
}

function restoreView(camera: PerspectiveCamera, saved: SavedView, controls: OrbitLike | null): void {
  camera.position.copy(saved.position);
  camera.quaternion.copy(saved.quaternion);
  camera.fov = saved.fov;
  camera.near = saved.near;
  camera.far = saved.far;
  camera.updateProjectionMatrix();
  if (controls && saved.target) {
    controls.target.copy(saved.target);
    controls.update();
  }
}

export function CameraRig() {
  const lookThrough = useEditor((s) => s.lookThrough);
  const viewRequest = useEditor((s) => s.viewRequest);
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as unknown as OrbitLike | null;
  const handled = useRef(viewRequest?.n ?? 0);

  // Enter: save the editor view once (switching cameras keeps it). Exit: restore it.
  useEffect(() => {
    if (!(camera instanceof PerspectiveCamera)) return;
    if (lookThrough && !viewState.editorView) {
      viewState.editorView = {
        position: camera.position.clone(), quaternion: camera.quaternion.clone(), fov: camera.fov,
        near: camera.near, far: camera.far, target: controls?.target.clone() ?? null,
      };
    } else if (!lookThrough && viewState.editorView) {
      const saved = viewState.editorView;
      viewState.editorView = null;
      restoreView(camera, saved, controls);
    }
  }, [lookThrough, camera, controls]);

  // "Set view to camera": runs after the exit above when both change together.
  useEffect(() => {
    if (!viewRequest || viewRequest.n === handled.current) return;
    handled.current = viewRequest.n;
    const entity = sceneAtPlayhead().entities[viewRequest.cameraId];
    if (entity?.kind !== 'camera') return;
    const pose = cameraPoseAt(entity, cameraClock.t);
    camera.position.copy(pose.position);
    camera.quaternion.copy(pose.quaternion);
    if (controls) {
      const look = entity.lookAt ? sceneTargets.point(entity.lookAt.targetId, entity.lookAt.bone, new Vector3()) : null;
      const pivot = look ?? forward.set(0, 0, -1).applyQuaternion(pose.quaternion).multiplyScalar(2).add(pose.position);
      controls.target.copy(pivot);
      controls.update();
    }
  }, [viewRequest, camera, controls]);

  useTimedFrame('camera rig', (state) => {
    // B14: the scene clock is the playhead; cameras resolve with their keyed transform and params.
    const t = playback.get().time;
    cameraClock.t = t;
    recordFollowTargets(t);
    clearTransitionFx();
    frameScissor.set(null);
    let id = editor.get().lookThrough;
    if (!id) return;
    const doc = sceneAtPlayhead();
    // C3: the scene-camera view switches to the camera the track names at the playhead.
    const shot = editor.get().sceneView ? shotAt(doc.timeline.cameraTrack, t) : null;
    if (shot) {
      const want = sceneCameraAt(doc, t);
      if (want && want !== id) {
        editor.set({ lookThrough: want });
        id = want;
      }
    }
    const entity = doc.entities[id];
    if (entity?.kind !== 'camera') {
      editor.set({ lookThrough: null });
      return;
    }
    const view = state.camera;
    if (!(view instanceof PerspectiveCamera)) return;
    cameraPoseAt(entity, t, lookThroughPose);
    let focalScale = 1;
    const tr = shot?.transition;
    if (tr && shot) {
      if (tr.type === 'whip') {
        const w = whipAt(tr.progress);
        lookThroughPose.quaternion.premultiply(yaw.setFromAxisAngle(UP, (w.yawDeg * Math.PI) / 180));
        transitionFx.blur = w.blur;
      } else if (tr.type === 'zoom') focalScale *= zoomPunchAt(tr.progress);
      else {
        transitionFx.otherCameraId = shot.cameraId === tr.toId ? tr.fromId : tr.toId;
        transitionFx.mix = crossfadeOther(tr.progress);
      }
    }
    const tl = doc.timeline;
    if (tl.timeRemap.length) focalScale *= freezeZoomAt(timeMapOf(tl), tl.timeRemap, playback.get().outTime);
    const focal = Math.min(600, cameraFocalAt(entity, lookThroughPose, t) * focalScale);
    lookThroughLens.focalMm = focal;
    placeView(view, entity, doc, lookThroughPose, focal, state.size.width, state.size.height);
    // PERF3: the editor draws only the camera frame (renders never scissor).
    if (currentQualitySettings().frameScissor) {
      const { width, height } = state.size;
      frameScissor.set(frameRect(width, height, aspectRatio(entity.aspect, doc.render)), width, height);
    }
  }, 0.5);

  return null;
}
