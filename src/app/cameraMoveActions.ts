// Camera move, path and impact actions (C2, SPEC §25.3–§25.6): build a move from the camera as it is at the range
// start (keys sampled, look-at resolved) and write it in one step; create and edit the camera path (the selected path
// point is editor state); add, bind and edit impact bursts; drag trajectory keys. Every change is a command.
import { Vector3 } from 'three';
import { create } from 'zustand';
import { evaluateEntity } from '../animation/timeline/evaluate.ts';
import type { Easing, KeyTransform } from '../animation/timeline/model.ts';
import { lookAtQuaternion } from '../cameras/constraints.ts';
import { degOfQuat, forwardOf, quatOfDeg } from '../cameras/interpolate.ts';
import { type CameraMoveKind, MOVES, planMove } from '../cameras/moves.ts';
import { IMPACT_DEFAULTS } from '../cameras/model.ts';
import { autoHandle, type CameraPath, defaultPath, pathActive, pointAfter } from '../cameras/path.ts';
import { applyCameraMove, setCameraImpacts, setCameraPath } from '../document/commands/cameraMoves.ts';
import { setKeys } from '../document/commands/timeline/keys.ts';
import { createId } from '../document/factory.ts';
import { docs } from '../document/store.ts';
import type { CameraEntity, CameraImpact, Id, SceneDoc, Vec3 } from '../document/types.ts';
import { sceneTargets } from '../viewport/views/cameraTargets.ts';
import { editor } from './editorStore.ts';
import { playback } from './playback.ts';
import { prankState } from './prankActions.ts';

const doc = (): SceneDoc => docs.store.getState().doc;
const toVec = (v: Vector3): Vec3 => [v.x, v.y, v.z];

/** The camera with its keys sampled at scene time `t`. */
export function cameraAt(id: Id, t: number): CameraEntity | null {
  const d = doc();
  const raw = d.entities[id];
  if (raw?.kind !== 'camera') return null;
  const e = evaluateEntity(raw, d.timeline.tracks[id], t);
  return e.kind === 'camera' ? e : null;
}

export interface MoveForm {
  kind: CameraMoveKind;
  start: number;
  duration: number;
  intensity: number;
  direction: 1 | -1;
  easing: Easing;
  ease: number;
  target: { targetId: Id; bone?: string } | null;
  impact: boolean;
}

export function defaultMoveForm(kind: CameraMoveKind, start: number): MoveForm {
  const spec = MOVES[kind];
  return { kind, start, duration: spec.duration, intensity: spec.intensity, direction: 1, easing: spec.easing, ease: 1, target: null, impact: true };
}

/** Writes a move over [start, start + duration]; one undo step. Returns false (with a toast) when it cannot. */
export function applyMove(id: Id, form: MoveForm): boolean {
  const camera = cameraAt(id, form.start);
  if (!camera) return false;
  const spec = MOVES[form.kind];
  const position = camera.transform.position;
  const look = camera.lookAt ? sceneTargets.point(camera.lookAt.targetId, camera.lookAt.bone, new Vector3()) : null;
  const aimDeg = look ? degOfQuat(lookAtQuaternion(new Vector3(...position), look, 0)) : camera.transform.rotationDeg;
  let target: { targetId: Id; bone?: string; point: Vec3 } | undefined;
  if (form.target && spec.target !== 'none') {
    const p = sceneTargets.point(form.target.targetId, form.target.bone, new Vector3());
    if (!p) {
      editor.toast('The target is missing', 'error');
      return false;
    }
    target = { ...form.target, point: toVec(p) };
  }
  const duration = Math.min(form.duration, Math.max(0.05, doc().timeline.duration - form.start));
  const result = planMove({
    kind: form.kind, start: form.start, duration, intensity: form.intensity, direction: form.direction, easing: form.easing, ease: form.ease,
    camera: { position, rotationDeg: camera.transform.rotationDeg, aimDeg, focalLengthMm: camera.focalLengthMm, rollDeg: camera.rollDeg },
    ...(target ? { target } : {}),
    impact: form.kind === 'crashZoom' && form.impact ? { id: createId(), seed: Math.floor(Math.random() * 100000) } : null,
  });
  if ('error' in result) {
    editor.toast(result.error, 'error');
    return false;
  }
  docs.dispatch(applyCameraMove, { id, plan: result, label: spec.label });
  const drivers = [camera.follow && 'Follow', pathActive(camera.path) && 'The path'].filter(Boolean);
  if (drivers.length && result.transformKeys) editor.toast(`${drivers[0]} still drives the position; turn it off to see the move`);
  else if (result.note) editor.toast(result.note);
  return true;
}

/** "Use in/out": the move range from the timeline's in/out range (null when none is set). */
export function inOutRange(): { start: number; duration: number } | null {
  const io = doc().timeline.inOut;
  return io ? { start: io[0], duration: io[1] - io[0] } : null;
}

// --- Path ----------------------------------------------------------------------------------------------------------

/** The path point selected in the viewport path editor. */
export const usePathEditor = create<{ cameraId: Id | null; index: number | null }>(() => ({ cameraId: null, index: null }));

export const selectPathPoint = (cameraId: Id | null, index: number | null): void => usePathEditor.setState({ cameraId, index });

function writePath(id: Id, path: CameraPath | null, label: string, coalesce?: string): void {
  docs.dispatch(setCameraPath, { id, path, label, ...(coalesce ? { coalesce: `path:${id}:${coalesce}` } : {}) });
}

/** A new path from the camera's place at the playhead, 2.5 m along its view, starting at the playhead. */
export function createPath(id: Id): void {
  const t = playback.get().time;
  const camera = cameraAt(id, t);
  if (!camera) return;
  const p0 = camera.transform.position;
  const f = forwardOf(quatOfDeg(camera.transform.rotationDeg));
  const p1: Vec3 = [p0[0] + f[0] * 2.5, p0[1] + f[1] * 2.5, p0[2] + f[2] * 2.5].map((v) => Math.round(v * 1e4) / 1e4) as Vec3;
  const total = doc().timeline.duration;
  const duration = Math.max(0.5, Math.min(4, total - t));
  writePath(id, defaultPath([{ id: createId(), position: [...p0] }, { id: createId(), position: p1 }], t, duration), 'Add camera path');
  selectPathPoint(id, 1);
}

const pathOf = (id: Id): CameraPath | undefined => {
  const e = doc().entities[id];
  return e?.kind === 'camera' ? e.path : undefined;
};

export function editPath(id: Id, patch: Partial<CameraPath>, label: string, coalesce?: string): void {
  const path = pathOf(id);
  if (path) writePath(id, { ...path, ...patch }, label, coalesce);
}

export function removePath(id: Id): void {
  writePath(id, null, 'Remove camera path');
  selectPathPoint(null, null);
}

/** Adds a point after `index` (half-way to the next one, or past the last) and selects it. */
export function addPathPoint(id: Id, index: number | null): void {
  const path = pathOf(id);
  if (!path) return;
  const at = index ?? path.points.length - 1;
  const point = pointAfter(path.points, at, createId());
  const points = [...path.points.slice(0, at + 1), point, ...path.points.slice(at + 1)];
  writePath(id, { ...path, points }, 'Add path point');
  selectPathPoint(id, at + 1);
}

export function deletePathPoint(id: Id, index: number): void {
  const path = pathOf(id);
  if (!path || !path.points[index]) return;
  if (path.points.length <= 2) {
    editor.toast('A path needs two points: remove the path instead');
    return;
  }
  writePath(id, { ...path, points: path.points.filter((_, i) => i !== index) }, 'Delete path point');
  selectPathPoint(id, Math.min(index, path.points.length - 2));
}

/** Moves a point (or its handle) during a drag; the drag is one transaction. */
export function movePathPoint(id: Id, index: number, position: Vec3, which: 'point' | 'handle'): void {
  const path = pathOf(id);
  const point = path?.points[index];
  if (!path || !point) return;
  const r = (v: number): number => Math.round(v * 1e4) / 1e4;
  const next = which === 'point'
    ? { ...point, position: position.map(r) as Vec3 }
    : { ...point, handle: position.map((v, i) => r(v - point.position[i]!)) as Vec3 };
  writePath(id, { ...path, points: path.points.map((p, i) => (i === index ? next : p)) }, which === 'point' ? 'Move path point' : 'Move path handle');
}

/** Adds a Bezier handle to a point (starting from its automatic tangent) or removes it. */
export function togglePathHandle(id: Id, index: number): void {
  const path = pathOf(id);
  const point = path?.points[index];
  if (!path || !point) return;
  const next = point.handle ? { id: point.id, position: point.position } : { ...point, handle: autoHandle(path.points, index) };
  writePath(id, { ...path, points: path.points.map((p, i) => (i === index ? next : p)) }, point.handle ? 'Remove handle' : 'Add handle');
}

// --- Impacts -------------------------------------------------------------------------------------------------------

const impactsOf = (id: Id): CameraImpact[] => {
  const e = doc().entities[id];
  return e?.kind === 'camera' ? e.impacts ?? [] : [];
};

export function addImpact(id: Id, t = playback.get().time): void {
  const impact: CameraImpact = { id: createId(), t, ...IMPACT_DEFAULTS, seed: Math.floor(Math.random() * 100000) };
  docs.dispatch(setCameraImpacts, { id, impacts: [...impactsOf(id), impact], label: 'Add impact shake' });
}

export function editImpact(id: Id, impactId: Id, patch: Partial<CameraImpact> & { eventId?: string | undefined }, label: string, coalesce?: string): void {
  const impacts = impactsOf(id).map((i) => {
    if (i.id !== impactId) return i;
    const next = { ...i, ...patch };
    if ('eventId' in patch && !patch.eventId) delete next.eventId;
    return next;
  });
  docs.dispatch(setCameraImpacts, { id, impacts, label, ...(coalesce ? { coalesce: `impact:${impactId}:${coalesce}` } : {}) });
}

export function removeImpact(id: Id, impactId: Id): void {
  docs.dispatch(setCameraImpacts, { id, impacts: impactsOf(id).filter((i) => i.id !== impactId), label: 'Remove impact shake' });
}

export interface EventOption {
  id: Id;
  label: string;
  t: number;
}

/** Events an impact can be bound to: manual events on every Events row, then the derived cushion triggers. */
export function impactEventOptions(d: SceneDoc = doc()): EventOption[] {
  const out: EventOption[] = [];
  for (const [entityId, tracks] of Object.entries(d.timeline.tracks)) {
    const name = d.entities[entityId]?.name ?? '?';
    for (const ev of tracks.events ?? []) out.push({ id: ev.id, label: `${name} · ${ev.kind} @ ${ev.t.toFixed(2)} s`, t: ev.t });
  }
  for (const ev of prankState(d).derived) {
    out.push({ id: ev.id, label: `${d.entities[ev.cushionId]?.name ?? 'Cushion'} (auto) @ ${ev.t.toFixed(2)} s`, t: ev.t });
  }
  return out.sort((a, b) => a.t - b.t);
}

// --- Trajectory ----------------------------------------------------------------------------------------------------

/** Moves the position of the transform key at `t` (inside a drag transaction). */
export function moveTrajectoryKey(id: Id, t: number, value: KeyTransform, position: Vec3): void {
  const r = (v: number): number => Math.round(v * 1e4) / 1e4;
  docs.dispatch(setKeys, { entries: [{ id, row: 'transform', t, value: { ...value, position: position.map(r) as Vec3 } }], label: 'Move camera key' });
}
