// Camera actions (C1, SPEC §25): add a camera from the current view, look through (C), "Set camera to current view" /
// "Set view to camera", the active camera and camera edits. Each change is one command (one undo step); slider
// drags coalesce or run inside a transaction.
import { PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { positionOf, rotationDegOf } from '../cameras/constraints.ts';
import { shotAt } from '../cameras/cuts.ts';
import { aspectRatio, focalForVerticalFov } from '../cameras/model.ts';
import { evaluateDoc } from '../animation/timeline/evaluate.ts';
import { addCamera, type CameraPatch, setActiveCamera, setCamera, setCameraView } from '../document/commands/camera.ts';
import { createCamera, createId } from '../document/factory.ts';
import { docs } from '../document/store.ts';
import type { CameraEntity, Id, SceneDoc, Vec3 } from '../document/types.ts';
import { viewState } from '../viewport/objects.ts';
import { type CameraOverlays, editor } from './editorStore.ts';
import { playback } from './playback.ts';

const doc = (): SceneDoc => docs.store.getState().doc;

export function cameraIds(): Id[] {
  const { order, entities } = doc();
  return order.filter((id) => entities[id]?.kind === 'camera');
}

export function cameraById(id: Id | null | undefined): CameraEntity | undefined {
  const entity = id ? doc().entities[id] : undefined;
  return entity?.kind === 'camera' ? entity : undefined;
}

function nextCameraName(): string {
  const names = new Set(Object.values(doc().entities).map((e) => e.name));
  let n = cameraIds().length + 1;
  while (names.has(`Camera ${n}`)) n++;
  return `Camera ${n}`;
}

/**
 * The editor view as a camera of `ratio`: position, rotation and the focal length whose frame shows exactly what
 * the look-through safe frame would cover in the current viewport. Null before the viewport's first frame.
 */
export function editorViewAsCamera(ratio: number): { position: Vec3; rotationDeg: Vec3; focalLengthMm: number } | null {
  const saved = viewState.editorView;
  const camera = viewState.camera;
  if (!camera) return null;
  const position = saved ? saved.position : camera.position;
  const quaternion = saved ? saved.quaternion : camera.quaternion;
  const fov = saved ? saved.fov : camera instanceof PerspectiveCamera ? camera.fov : 45;
  const viewAspect = camera instanceof PerspectiveCamera ? camera.aspect : 16 / 9;
  // The frame fills the viewport height when the camera is narrower than the viewport, else its width.
  const share = Math.min(1, viewAspect / ratio);
  const vFov = (2 * Math.atan(Math.tan((fov * Math.PI) / 360) * share) * 180) / Math.PI;
  return {
    position: positionOf(new Vector3().copy(position)),
    rotationDeg: rotationDegOf(new Quaternion().copy(quaternion)),
    focalLengthMm: Math.round(focalForVerticalFov(vFov, ratio) * 10) / 10,
  };
}

/** Adds a camera framing the current editor view (the first camera becomes the active one) and selects it. */
export function addCameraFromView(): Id {
  const id = createId();
  const entity = createCamera(id, nextCameraName());
  const view = editorViewAsCamera(aspectRatio(entity.aspect, doc().render));
  if (view) {
    entity.transform.position = view.position;
    entity.transform.rotationDeg = view.rotationDeg;
    entity.focalLengthMm = view.focalLengthMm;
  }
  docs.dispatch(addCamera, { entity });
  editor.select([id]);
  return id;
}

/**
 * Alt+C (follow-up #32): a new camera that sees exactly what you see. In the editor view it frames the view; while
 * looking through a camera it copies the shot you see at the playhead (the pose the view shows, lens, frame, focus and
 * look) as a plain camera without that camera's look-at, follow, path or shake. Selected, with a toast.
 */
export function addCameraHere(): Id {
  const current = cameraById(editor.get().lookThrough);
  if (!current) {
    const id = addCameraFromView();
    editor.toast(`${cameraById(id)?.name ?? 'Camera'} added: it sees what you see`);
    return id;
  }
  const { time, unkeyed } = playback.get();
  const evaluated = evaluateDoc(doc(), time, unkeyed).entities[current.id];
  const live = evaluated?.kind === 'camera' ? evaluated : current;
  const id = createId();
  const entity = createCamera(id, nextCameraName());
  const view = viewState.camera;
  entity.transform.position = view ? positionOf(new Vector3().copy(view.position)) : [...live.transform.position];
  entity.transform.rotationDeg = view ? rotationDegOf(new Quaternion().copy(view.quaternion)) : [...live.transform.rotationDeg];
  Object.assign(entity, structuredClone({
    focalLengthMm: live.focalLengthMm, aspect: live.aspect, dof: live.dof, effects: live.effects, exposureEV: live.exposureEV,
    whiteBalanceK: live.whiteBalanceK, look: live.look,
  }));
  // The view already shows the roll.
  entity.rollDeg = view ? 0 : live.rollDeg;
  docs.dispatch(addCamera, { entity });
  editor.select([id]);
  editor.toast(`${entity.name} added: a copy of the shot you see`);
  return id;
}

/** "Set camera to current view" (one step). Constraints still win: the toast says so. */
export function setCameraToView(id: Id): void {
  const camera = cameraById(id);
  if (!camera) return;
  const view = editorViewAsCamera(aspectRatio(camera.aspect, doc().render));
  if (!view) return;
  docs.dispatch(setCameraView, { id, ...view });
  if (camera.lookAt || camera.follow) {
    editor.toast(`${camera.lookAt ? 'Look-at' : 'Follow'} still drives ${camera.name}; remove it to keep this framing`);
  }
}

/** "Set view to camera": the editor view jumps to the camera's pose (and stops looking through). */
export function setViewToCamera(id: Id): void {
  if (!cameraById(id)) return;
  editor.set((s) => ({ lookThrough: null, viewRequest: { cameraId: id, n: (s.viewRequest?.n ?? 0) + 1 } }));
}

/** C: looks through the selected camera (else the active one, else the first); again (or Escape) returns. */
export function toggleLookThrough(): void {
  const { lookThrough, selection } = editor.get();
  if (lookThrough) {
    exitLookThrough();
    return;
  }
  const selected = selection.length === 1 ? cameraById(selection[0])?.id : undefined;
  // C3: without a selected camera, a camera track means the scene-camera view (it follows the cuts).
  if (!selected && doc().timeline.cameraTrack.length > 0) {
    lookThroughScene();
    return;
  }
  const id = selected ?? cameraById(doc().activeCameraId)?.id ?? cameraIds()[0];
  if (!id) {
    editor.toast('No camera yet: add one with "Add camera" in the viewport toolbar');
    return;
  }
  lookThroughCamera(id);
}

export function lookThroughCamera(id: Id): void {
  if (cameraById(id)) editor.set({ lookThrough: id, sceneView: false });
}

/** C3: the scene-camera view: looks through the camera the camera track names at the playhead (else the active one). */
export function lookThroughScene(): void {
  const d = doc();
  const id = sceneCameraAt(d, playback.get().time) ?? cameraIds()[0];
  if (!id) {
    editor.toast('No camera yet: add one with "Add camera" in the viewport toolbar');
    return;
  }
  editor.set({ lookThrough: id, sceneView: true });
}

/** The camera the video shows at scene time t: the camera track's shot, else the active camera. */
export function sceneCameraAt(d: SceneDoc, t: number): Id | null {
  const shot = shotAt(d.timeline.cameraTrack, t).cameraId;
  if (shot && d.entities[shot]?.kind === 'camera') return shot;
  return d.activeCameraId && d.entities[d.activeCameraId]?.kind === 'camera' ? d.activeCameraId : null;
}

export function exitLookThrough(): void {
  editor.set({ lookThrough: null, sceneView: false });
}

export function setActive(id: Id | null): void {
  docs.dispatch(setActiveCamera, { id });
}

/** Edits cameras (one step; `coalesce` merges a burst of edits, e.g. typing). */
export function editCamera(ids: readonly Id[], patch: CameraPatch, label?: string, coalesce?: string): void {
  docs.dispatch(setCamera, { ids: [...ids], patch, label, coalesce });
}

export function toggleOverlay(key: keyof CameraOverlays): void {
  editor.set((s) => ({ overlays: { ...s.overlays, [key]: !s.overlays[key] } }));
}
