// Camera move, path and impact commands (SPEC §25.3–§25.6, C2). Applying a move replaces the keys inside its range
// on the rows it writes (transform, focal, roll) and applies its constraint changes (look-at, dolly zoom, impact) in
// one undo step. Paths and impacts are set whole (the panel and the path editor build the next value); drags
// coalesce or run inside a transaction.
import type { Draft } from 'immer';
import { type Keyframe, sameKeyTime, snapToFrame } from '../../animation/timeline/model.ts';
import { paramRow } from '../../animation/timeline/rows.ts';
import { PATH_DURATION_RANGE, type CameraPath } from '../../cameras/path.ts';
import type { MovePlan } from '../../cameras/moves.ts';
import type { Command } from '../store.ts';
import type { CameraEntity, CameraImpact, DollyZoomConstraint, Id, SceneDoc } from '../types.ts';
import { keyList, plain, pruneTracks, tracksOf, upsertKey } from './timeline/keys.ts';

const clamp = (v: number, min: number, max: number): number => (Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min);

function cameraOf(doc: Draft<SceneDoc>, id: Id): Draft<CameraEntity> | null {
  const e = doc.entities[id];
  return e?.kind === 'camera' ? e : null;
}

/** Replaces the keys of `row` inside [start, end] (half a frame of tolerance) with `keys`. */
function replaceKeys<T>(doc: Draft<SceneDoc>, id: Id, row: string, start: number, end: number, keys: readonly Keyframe<T>[]): void {
  const fps = doc.timeline.fps;
  const list = keyList(tracksOf(doc, id), row, true) as Keyframe<T>[] | null;
  if (!list) return;
  const a = snapToFrame(start, fps);
  const b = snapToFrame(end, fps);
  for (let i = list.length - 1; i >= 0; i--) {
    const t = list[i]!.t;
    if ((t >= a || sameKeyTime(t, a, fps)) && (t <= b || sameKeyTime(t, b, fps))) list.splice(i, 1);
  }
  for (const key of keys) {
    const t = snapToFrame(Math.min(Math.max(0, key.t), doc.timeline.duration), fps);
    upsertKey(list, t, plain(key.value), fps, key.easing);
    const written = list.find((k) => sameKeyTime(k.t, t, fps));
    if (written) {
      if (key.ease !== undefined && key.ease < 1) written.ease = key.ease;
      else delete written.ease;
    }
  }
}

export const applyCameraMove: Command<{ id: Id; plan: MovePlan; label: string }> = {
  type: 'camera/move',
  label: ({ label }) => label,
  apply: (doc, { id, plan }) => {
    const camera = cameraOf(doc, id);
    if (!camera) return;
    const { start, end } = plan;
    if (plan.transformKeys?.length) replaceKeys(doc, id, 'transform', start, end, plan.transformKeys);
    if (plan.focalKeys?.length) replaceKeys(doc, id, paramRow('camera.focal'), start, end, plan.focalKeys);
    if (plan.rollKeys?.length) replaceKeys(doc, id, paramRow('camera.roll'), start, end, plan.rollKeys);
    if (plan.lookAt === null) delete camera.lookAt;
    else if (plan.lookAt && plan.lookAt.targetId !== id && doc.entities[plan.lookAt.targetId]) camera.lookAt = { ...plan.lookAt };
    if (plan.dollyZoom && doc.entities[plan.dollyZoom.targetId]) camera.dollyZoom = { ...plan.dollyZoom };
    else if (camera.dollyZoom && camera.dollyZoom.start < end && camera.dollyZoom.end > start && (plan.transformKeys || plan.focalKeys)) {
      // A new move over an old dolly zoom's range replaces it.
      delete camera.dollyZoom;
    }
    if (plan.impact) (camera.impacts ??= []).push({ ...plan.impact });
    pruneTracks(doc, id);
  },
};

/** A path made safe: clamped duration and ease, points copied. */
export function cleanPath(path: CameraPath): CameraPath {
  const out: CameraPath = {
    enabled: path.enabled,
    points: path.points.map((p) => (p.handle ? { id: p.id, position: [...p.position], handle: [...p.handle] } : { id: p.id, position: [...p.position] })),
    start: Number.isFinite(path.start) ? Math.max(0, path.start) : 0,
    duration: clamp(path.duration, PATH_DURATION_RANGE[0], PATH_DURATION_RANGE[1]),
    easing: path.easing,
    aim: path.aim,
  };
  if (path.ease !== undefined && path.ease < 1) out.ease = clamp(path.ease, 0, 1);
  if (path.lookAt) out.lookAt = { ...path.lookAt };
  return out;
}

/** Sets (or removes, null) a camera's path. */
export const setCameraPath: Command<{ id: Id; path: CameraPath | null; label: string; coalesce?: string }> = {
  type: 'camera/path',
  label: ({ label }) => label,
  coalesceKey: ({ coalesce }) => coalesce,
  apply: (doc, { id, path }) => {
    const camera = cameraOf(doc, id);
    if (!camera) return;
    if (!path) {
      delete camera.path;
      return;
    }
    const next = cleanPath(plain(path));
    if (next.lookAt && (next.lookAt.targetId === id || !doc.entities[next.lookAt.targetId])) delete next.lookAt;
    camera.path = next;
  },
};

/** Sets a camera's impact bursts (amplitude 0–20°, frequency 0–60 Hz). */
export const setCameraImpacts: Command<{ id: Id; impacts: CameraImpact[]; label: string; coalesce?: string }> = {
  type: 'camera/impacts',
  label: ({ label }) => label,
  coalesceKey: ({ coalesce }) => coalesce,
  apply: (doc, { id, impacts }) => {
    const camera = cameraOf(doc, id);
    if (!camera) return;
    if (!impacts.length) {
      delete camera.impacts;
      return;
    }
    camera.impacts = impacts.map((i) => {
      const next: CameraImpact = {
        id: i.id, t: Number.isFinite(i.t) ? Math.max(0, i.t) : 0, amplitude: clamp(i.amplitude, 0, 20),
        frequency: clamp(i.frequency, 0, 60), seed: Math.round(Number.isFinite(i.seed) ? i.seed : 1),
      };
      if (i.eventId) next.eventId = i.eventId;
      return next;
    });
  },
};

/** Sets or removes (null) the dolly zoom constraint. */
export const setDollyZoom: Command<{ id: Id; value: DollyZoomConstraint | null }> = {
  type: 'camera/dolly-zoom',
  label: ({ value }) => (value ? 'Dolly zoom' : 'Remove dolly zoom'),
  apply: (doc, { id, value }) => {
    const camera = cameraOf(doc, id);
    if (!camera) return;
    if (value && doc.entities[value.targetId]) camera.dollyZoom = { ...value };
    else delete camera.dollyZoom;
  },
};
