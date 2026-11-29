// Camera pose resolution (SPEC §25.3): base transform → follow (position) → path (C2: position, and the aim unless
// 'camera') → look-at (rotation, keeps roll) → roll → shake (plus C2 impact bursts). The lens resolves after the pose
// (C2 dolly zoom: the focal length from the subject's depth). Deterministic for a given scene time and target positions; the viewport, the panel and (later) the offline
// renderer share it. Targets are resolved through a small interface so this file stays free of React and runtimes.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import type { Id, Transform, Vec3 } from '../document/types.ts';
import { dollyZoomActive, dollyZoomFocal } from './dollyZoom.ts';
import { followPosition } from './follow.ts';
import { aspectRatio, type CameraParams, fieldOfView } from './model.ts';
import { pathActive, pathPoseAt } from './path.ts';
import { totalShakeAt } from './shake.ts';

const DEG = Math.PI / 180;
const UP = new Vector3(0, 1, 0);
const AXIS_Z = new Vector3(0, 0, 1);
const AXIS_X = new Vector3(1, 0, 0);
const tmpQ = new Quaternion();
const tmpM = new Matrix4();
const tmpE = new Euler();
const tmpV = new Vector3();
const tmpUp = new Vector3();

export interface CameraPose {
  position: Vector3;
  quaternion: Quaternion;
}

export const createPose = (): CameraPose => ({ position: new Vector3(), quaternion: new Quaternion() });

/** What constraints need from the scene. */
export interface TargetResolver {
  /** World point of an entity, bone-resolved (characters default to the head), or null when it is missing. */
  point(targetId: Id, bone: string | undefined, out: Vector3): Vector3 | null;
  /** World yaw (degrees) of an entity's root, for target-space follow offsets. */
  yawDeg(targetId: Id): number;
  /** The follow target at an earlier scene time (windowed average); null falls back to the current point. */
  sampleAt?(targetId: Id, bone: string | undefined, time: number): Vec3 | null;
  /** C2: scene time of an event (manual or derived) an impact is bound to; null when it is gone. */
  eventTime?(eventId: Id): number | null;
}

export type CameraLike = CameraParams & { transform: Transform };

/** A look-at's up: the camera's own hint (normalized) when it has a usable one, else world up +Y. */
function upOf(hint: Vec3 | undefined): Vector3 {
  if (!hint) return UP;
  const len = Math.hypot(hint[0], hint[1], hint[2]);
  return Number.isFinite(len) && len > 1e-6 ? tmpUp.set(hint[0] / len, hint[1] / len, hint[2] / len) : UP;
}

/**
 * Camera orientation looking from `eye` at `target` with world up +Y (or `up`: the frame's top leans toward it), then
 * rolled by `rollDeg` about the view axis.
 */
export function lookAtQuaternion(eye: Vector3, target: Vector3, rollDeg: number, out = new Quaternion(), up?: Vec3): Quaternion {
  if (eye.distanceToSquared(target) < 1e-12) out.identity();
  else out.setFromRotationMatrix(tmpM.lookAt(eye, target, upOf(up)));
  if (rollDeg !== 0) out.multiply(tmpQ.setFromAxisAngle(AXIS_Z, rollDeg * DEG));
  return out;
}

/**
 * QR11: a look-at that keeps the target at `frame` (normalized −1…1, y up) instead of the centre: the level look-at,
 * turned about world up and tilted about the camera's right by the angles of that frame position at the current lens
 * (exact on the centre lines, close elsewhere), then rolled. With `up` (the camera's hint) the turn is about that axis.
 */
export function aimInFrame(eye: Vector3, target: Vector3, frame: readonly [number, number], camera: Pick<CameraParams, 'focalLengthMm' | 'aspect' | 'rollDeg'>, out = new Quaternion(), up?: Vec3): Quaternion {
  const fov = fieldOfView(camera.focalLengthMm, aspectRatio(camera.aspect, { width: 16, height: 9 }));
  const yaw = Math.atan(frame[0] * Math.tan((fov.horizontal / 2) * DEG));
  const pitch = Math.atan(frame[1] * Math.tan((fov.vertical / 2) * DEG));
  lookAtQuaternion(eye, target, 0, out, up);
  out.premultiply(tmpQ.setFromAxisAngle(upOf(up), yaw));
  out.multiply(tmpQ.setFromAxisAngle(AXIS_X, -pitch));
  if (camera.rollDeg !== 0) out.multiply(tmpQ.setFromAxisAngle(AXIS_Z, camera.rollDeg * DEG));
  return out;
}

/** The document rotation (XYZ Euler, degrees) plus the camera roll about its view axis. */
export function baseQuaternion(rotationDeg: Vec3, rollDeg: number, out = new Quaternion()): Quaternion {
  out.setFromEuler(tmpE.set(rotationDeg[0] * DEG, rotationDeg[1] * DEG, rotationDeg[2] * DEG, 'XYZ'));
  if (rollDeg !== 0) out.multiply(tmpQ.setFromAxisAngle(AXIS_Z, rollDeg * DEG));
  return out;
}

/** Applies a local shake offset (camera space) on top of a pose. */
export function applyShake(pose: CameraPose, rotationDeg: Vec3, position: Vec3): void {
  if (position[0] !== 0 || position[1] !== 0 || position[2] !== 0) {
    pose.position.add(tmpV.set(position[0], position[1], position[2]).applyQuaternion(pose.quaternion));
  }
  if (rotationDeg[0] !== 0 || rotationDeg[1] !== 0 || rotationDeg[2] !== 0) {
    pose.quaternion.multiply(tmpQ.setFromEuler(tmpE.set(rotationDeg[0] * DEG, rotationDeg[1] * DEG, rotationDeg[2] * DEG, 'YXZ')));
  }
}

/** The camera's pose at scene time `t` with every constraint applied. */
export function resolveCameraPose(camera: CameraLike, t: number, resolver: TargetResolver, out: CameraPose = createPose()): CameraPose {
  const [x, y, z] = camera.transform.position;
  out.position.set(x, y, z);

  const follow = camera.follow;
  if (follow) {
    const now = resolver.point(follow.targetId, follow.bone, new Vector3());
    if (now) {
      const current: Vec3 = [now.x, now.y, now.z];
      const sample = (time: number): Vec3 => (time === t ? current : resolver.sampleAt?.(follow.targetId, follow.bone, time) ?? current);
      const p = followPosition(follow, t, sample, resolver.yawDeg(follow.targetId));
      out.position.set(p[0], p[1], p[2]);
    }
  }

  const path = pathActive(camera.path) ? camera.path : null;
  let tangent: Vec3 | null = null;
  if (path) {
    const p = pathPoseAt(path, t);
    out.position.set(p.position[0], p.position[1], p.position[2]);
    if (path.aim === 'tangent') tangent = p.tangent;
  }

  const aim = path?.lookAt ?? (tangent ? undefined : camera.lookAt);
  const look = aim ? resolver.point(aim.targetId, aim.bone, new Vector3()) : null;
  const frame = !path?.lookAt && camera.lookAt?.frame;
  const up = path?.lookAt ? undefined : camera.lookAt?.up;
  if (look && frame && (frame[0] !== 0 || frame[1] !== 0)) aimInFrame(out.position, look, frame, camera, out.quaternion, up);
  else if (look) lookAtQuaternion(out.position, look, camera.rollDeg, out.quaternion, up);
  else if (tangent) lookAtQuaternion(out.position, tmpV.set(tangent[0], tangent[1], tangent[2]).add(out.position), camera.rollDeg, out.quaternion);
  else baseQuaternion(camera.transform.rotationDeg, camera.rollDeg, out.quaternion);

  const shake = totalShakeAt(camera.shake, camera.impacts, t, resolver.eventTime?.bind(resolver));
  applyShake(out, shake.rotationDeg, shake.position);
  return out;
}

/**
 * The focal length at scene time `t`: the (keyed) focal, or inside a dolly zoom's range the one that keeps the subject
 * the same size (its depth in front of the camera at the resolved pose).
 */
export function resolveFocal(camera: CameraParams, pose: CameraPose, t: number, resolver: TargetResolver): number {
  const dz = camera.dollyZoom;
  if (!dollyZoomActive(dz, t)) return camera.focalLengthMm;
  const point = resolver.point(dz.targetId, dz.bone, new Vector3());
  return point ? dollyZoomFocal(dz.refFocalMm, dz.refDepth, focusDepth(pose, point, 1e-3)) : camera.focalLengthMm;
}

/** Distance from the camera to the plane through `point` facing the camera (focus distance), at least `min`. */
export function focusDepth(pose: CameraPose, point: Vector3, min = 0.05): number {
  const forward = tmpV.set(0, 0, -1).applyQuaternion(pose.quaternion);
  const depth = (point.x - pose.position.x) * forward.x + (point.y - pose.position.y) * forward.y + (point.z - pose.position.z) * forward.z;
  return Math.max(depth, min);
}

/** The DOF focus distance: the set distance, or the depth of the focus target (bone-resolved). */
export function resolveFocusDistance(camera: CameraParams, pose: CameraPose, resolver: TargetResolver): number {
  const focus = camera.dof.focus;
  if (focus.type === 'distance') return Math.max(focus.distance, 0.05);
  const point = resolver.point(focus.targetId, focus.bone, new Vector3());
  return point ? focusDepth(pose, point) : 3;
}

const round = (v: number, digits: number): number => {
  const f = 10 ** digits;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
};

/** XYZ Euler degrees of a quaternion (document units, rounded for clean files). */
export function rotationDegOf(q: Quaternion): Vec3 {
  const e = tmpE.setFromQuaternion(q, 'XYZ');
  return [round(e.x / DEG, 2), round(e.y / DEG, 2), round(e.z / DEG, 2)];
}

/** A world position rounded for clean files (0.1 mm). */
export function positionOf(v: Vector3): Vec3 {
  return [round(v.x, 4), round(v.y, 4), round(v.z, 4)];
}
