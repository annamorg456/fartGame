// Camera constraint targets in the realtime viewport (C1, SPEC §25.3): world points of entities (characters by bone,
// the face by default; other items by their bounding-box center), their yaw, and the follow history that feeds the
// windowed average. `cameraPoseAt` resolves any camera with these, so the frustum, the look-through view and the
// post effects all agree.
import { Box3, Euler, Quaternion, Vector3 } from 'three';
import { type CameraPose, createPose, resolveCameraPose, resolveFocal, type TargetResolver } from '../../cameras/constraints.ts';
import { PositionHistory } from '../../cameras/follow.ts';
import { prankState } from '../../app/prankActions.ts';
import { docs } from '../../document/store.ts';
import type { CameraEntity, Id, Vec3 } from '../../document/types.ts';
import { rootOf } from '../objects.ts';
import { characterRuntimes } from './characterRuntimes.ts';

const box = new Box3();
const q = new Quaternion();
const e = new Euler();
const tmp = new Vector3();

function entityPoint(targetId: Id, bone: string | undefined, out: Vector3): Vector3 | null {
  const entity = docs.store.getState().doc.entities[targetId];
  if (!entity) return null;
  if (entity.kind === 'character') {
    const runtime = characterRuntimes.get(targetId);
    if (runtime) {
      if (!bone) return runtime.eyePosition(out);
      const node = runtime.boneWorld(bone);
      if (node) return node.getWorldPosition(out);
    }
  }
  const root = rootOf(targetId);
  if (!root) return null;
  if (entity.kind === 'camera') return root.getWorldPosition(out);
  root.updateWorldMatrix(true, true);
  box.setFromObject(root);
  return box.isEmpty() ? root.getWorldPosition(out) : box.getCenter(out);
}

const histories = new Map<string, PositionHistory>();
const historyKey = (targetId: Id, bone: string | undefined): string => `${targetId}:${bone ?? ''}`;

export const sceneTargets: TargetResolver = {
  point: entityPoint,
  yawDeg(targetId) {
    const root = rootOf(targetId);
    if (!root) return 0;
    root.getWorldQuaternion(q);
    return (e.setFromQuaternion(q, 'YXZ').y * 180) / Math.PI;
  },
  sampleAt(targetId, bone, time) {
    return histories.get(historyKey(targetId, bone))?.sample(time) ?? null;
  },
  // C2: impacts bound to a manual event (any Events row) or a derived cushion trigger.
  eventTime(eventId) {
    const doc = docs.store.getState().doc;
    for (const tracks of Object.values(doc.timeline.tracks)) {
      const event = tracks.events?.find((e) => e.id === eventId);
      if (event) return event.t;
    }
    return prankState(doc).derived.find((e) => e.id === eventId)?.t ?? null;
  },
};

/**
 * Records the follow targets of every camera at scene time `t` (once per frame, before poses are resolved), so the
 * windowed average has the previous seconds to work with. Unused histories are dropped.
 */
export function recordFollowTargets(t: number): void {
  const used = new Set<string>();
  for (const entity of Object.values(docs.store.getState().doc.entities)) {
    if (entity.kind !== 'camera' || !entity.follow) continue;
    const { targetId, bone } = entity.follow;
    const key = historyKey(targetId, bone);
    if (used.has(key)) continue;
    used.add(key);
    const point = entityPoint(targetId, bone, tmp);
    if (!point) continue;
    let history = histories.get(key);
    if (!history) {
      history = new PositionHistory();
      histories.set(key, history);
    }
    const p: Vec3 = [point.x, point.y, point.z];
    history.record(t, p);
  }
  for (const key of histories.keys()) if (!used.has(key)) histories.delete(key);
}

/** The camera's pose at scene time `t` with constraints and shake (SPEC §25.3). */
export function cameraPoseAt(camera: CameraEntity, t: number, out: CameraPose = createPose()): CameraPose {
  return resolveCameraPose(camera, t, sceneTargets, out);
}

/** The camera's focal length at `t` for a resolved pose (C2: a dolly zoom computes it from the subject's depth). */
export function cameraFocalAt(camera: CameraEntity, pose: CameraPose, t: number): number {
  return resolveFocal(camera, pose, t, sceneTargets);
}

/** Scene clock shared by the camera views (set once per frame by the camera rig; seconds). */
export const cameraClock = { t: 0, frame: -1 };
