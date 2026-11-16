// Camera commands (SPEC §25, C1): add (the first camera becomes active), edit lens/DOF/effects/constraints/shake
// (nested partial patches, clamped), set the active camera, and "Set camera to current view" (one step).
import type { Draft } from 'immer';
import { clampSmoothing } from '../../cameras/follow.ts';
import { clampFocal, DEFAULT_CAMERA_LOOK, F_STOP_RANGE, FOCUS_RANGE } from '../../cameras/model.ts';
import type { Command } from '../store.ts';
import type {
  CameraAspect, CameraDof, CameraEffects, CameraEntity, CameraFollow, CameraLookAt, CameraLookParams, CameraShake, Entity, Id, Vec3,
} from '../types.ts';

export interface CameraPatch {
  focalLengthMm?: number;
  aspect?: CameraAspect;
  near?: number;
  far?: number;
  rollDeg?: number;
  exposureEV?: number;
  whiteBalanceK?: number;
  /** LGT2: bloom and grading. */
  look?: Partial<CameraLookParams>;
  dof?: Partial<CameraDof>;
  effects?: Partial<CameraEffects>;
  shake?: Partial<CameraShake>;
  /** null removes the constraint. */
  lookAt?: CameraLookAt | null;
  /** null removes it; a partial patch edits an existing follow (a new one needs `targetId`). */
  follow?: Partial<CameraFollow> | null;
}

const clamp = (v: number, min: number, max: number): number => (Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min);

/** Applies a patch to a camera (draft or plain object). Constraint targets never point at the camera itself. */
export function applyCameraPatch(camera: CameraEntity | Draft<CameraEntity>, patch: CameraPatch): void {
  if (patch.focalLengthMm !== undefined) camera.focalLengthMm = clampFocal(patch.focalLengthMm);
  if (patch.aspect !== undefined) camera.aspect = patch.aspect;
  if (patch.near !== undefined) camera.near = clamp(patch.near, 0.001, Math.min(10, camera.far * 0.5));
  if (patch.far !== undefined) camera.far = clamp(patch.far, Math.max(1, camera.near * 2), 10000);
  if (patch.rollDeg !== undefined) camera.rollDeg = clamp(patch.rollDeg, -180, 180);
  if (patch.exposureEV !== undefined) camera.exposureEV = clamp(patch.exposureEV, -10, 10);
  if (patch.whiteBalanceK !== undefined) camera.whiteBalanceK = clamp(patch.whiteBalanceK, 1000, 20000);
  if (patch.look) {
    const look = { ...DEFAULT_CAMERA_LOOK, ...camera.look };
    if (patch.look.bloom !== undefined) look.bloom = clamp(patch.look.bloom, 0, 1);
    for (const key of ['contrast', 'saturation', 'warmth'] as const) {
      const value = patch.look[key];
      if (value !== undefined) look[key] = clamp(value, -1, 1);
    }
    camera.look = look;
  }
  if (patch.dof) {
    const { enabled, focus, fStop } = patch.dof;
    if (enabled !== undefined) camera.dof.enabled = enabled;
    if (fStop !== undefined) camera.dof.fStop = clamp(fStop, F_STOP_RANGE[0], F_STOP_RANGE[1]);
    if (focus?.type === 'distance') camera.dof.focus = { type: 'distance', distance: clamp(focus.distance, FOCUS_RANGE[0], FOCUS_RANGE[1]) };
    else if (focus?.type === 'target' && focus.targetId !== camera.id) camera.dof.focus = { ...focus };
  }
  if (patch.effects) {
    for (const key of ['vignette', 'grain', 'motionBlur'] as const) {
      const value = patch.effects[key];
      if (value !== undefined) camera.effects[key] = clamp(value, 0, 1);
    }
  }
  if (patch.shake) {
    const s = patch.shake;
    if (s.enabled !== undefined) camera.shake.enabled = s.enabled;
    if (s.type !== undefined) camera.shake.type = s.type;
    if (s.amplitude !== undefined) camera.shake.amplitude = clamp(s.amplitude, 0, 20);
    if (s.frequency !== undefined) camera.shake.frequency = clamp(s.frequency, 0, 60);
    if (s.seed !== undefined) camera.shake.seed = Math.round(Number.isFinite(s.seed) ? s.seed : 1);
    if (s.triggerAt !== undefined) camera.shake.triggerAt = Number.isFinite(s.triggerAt) ? s.triggerAt : 0;
  }
  if (patch.lookAt === null) delete camera.lookAt;
  else if (patch.lookAt && patch.lookAt.targetId !== camera.id) camera.lookAt = { ...patch.lookAt };
  if (patch.follow === null) delete camera.follow;
  else if (patch.follow) applyFollowPatch(camera, patch.follow);
}

function applyFollowPatch(camera: CameraEntity | Draft<CameraEntity>, patch: Partial<CameraFollow>): void {
  const base = camera.follow;
  const targetId = patch.targetId ?? base?.targetId;
  if (!targetId || targetId === camera.id) return;
  const next: CameraFollow = {
    targetId,
    offset: [...(patch.offset ?? base?.offset ?? [0, 1.2, 3])] as Vec3,
    space: patch.space ?? base?.space ?? 'world',
    smoothing: clampSmoothing(patch.smoothing ?? base?.smoothing ?? 0.5),
  };
  const bone = 'bone' in patch ? patch.bone : base?.bone;
  if (bone) next.bone = bone;
  camera.follow = next;
}

/** Removes look-at, follow and focus targets whose entity is missing (or is the camera); returns true if any. */
export function dropMissingCameraTargets(camera: CameraEntity | Draft<CameraEntity>, entities: Record<Id, Entity | Draft<Entity>>): boolean {
  const gone = (id: Id): boolean => id === camera.id || !entities[id];
  let changed = false;
  if (camera.lookAt && gone(camera.lookAt.targetId)) {
    delete camera.lookAt;
    changed = true;
  }
  if (camera.follow && gone(camera.follow.targetId)) {
    delete camera.follow;
    changed = true;
  }
  if (camera.dof.focus.type === 'target' && gone(camera.dof.focus.targetId)) {
    camera.dof.focus = { type: 'distance', distance: 3 };
    changed = true;
  }
  // C2: a path's look-at falls back to its tangent aim; a dolly zoom without its subject is dropped (the focal keys stay).
  if (camera.path?.lookAt && gone(camera.path.lookAt.targetId)) {
    delete camera.path.lookAt;
    changed = true;
  }
  if (camera.dollyZoom && gone(camera.dollyZoom.targetId)) {
    delete camera.dollyZoom;
    changed = true;
  }
  return changed;
}

/** Adds a camera; it becomes the active camera when there is none. */
export const addCamera: Command<{ entity: CameraEntity }> = {
  type: 'camera/add',
  label: ({ entity }) => `Add ${entity.name}`,
  apply: (doc, { entity }) => {
    if (doc.entities[entity.id]) throw new Error(`Entity ${entity.id} already exists`);
    doc.entities[entity.id] = entity;
    doc.order.push(entity.id);
    const active = doc.activeCameraId ? doc.entities[doc.activeCameraId] : undefined;
    if (active?.kind !== 'camera') doc.activeCameraId = entity.id;
  },
};

export const setCamera: Command<{ ids: Id[]; patch: CameraPatch; label?: string; coalesce?: string }> = {
  type: 'camera/set',
  label: ({ label }) => label ?? 'Change camera',
  coalesceKey: ({ coalesce }) => coalesce,
  apply: (doc, { ids, patch }) => {
    for (const id of ids) {
      const camera = doc.entities[id];
      if (camera?.kind === 'camera') applyCameraPatch(camera, patch);
    }
  },
};

export const setActiveCamera: Command<{ id: Id | null }> = {
  type: 'camera/active',
  label: () => 'Set active camera',
  apply: (doc, { id }) => {
    if (id === null || doc.entities[id]?.kind === 'camera') doc.activeCameraId = id;
  },
};

/** "Set camera to current view": position, rotation and focal length from the editor view, no roll; one step. */
export const setCameraView: Command<{ id: Id; position: Vec3; rotationDeg: Vec3; focalLengthMm: number }> = {
  type: 'camera/view',
  label: () => 'Set camera to current view',
  apply: (doc, { id, position, rotationDeg, focalLengthMm }) => {
    const camera = doc.entities[id];
    if (camera?.kind !== 'camera') return;
    camera.transform.position = [...position];
    camera.transform.rotationDeg = [...rotationDeg];
    camera.rollDeg = 0;
    camera.focalLengthMm = clampFocal(focalLengthMm);
  },
};
