// Attachment resolution (SPEC §33.1), pure math on three.js matrices (no scene graph, no React):
//   characterRoot = targetFrame × attachFrame × [T(contact), B10] × T(offset) × R(yaw, pitch, roll) × inverse(seatPoint)
// The target frame has its scale removed, so scaling a target never changes the character's size; the attach point
// itself is stored in the target's local space and scaled with it, so it stays on the scaled surface.
// Attach-frame axes: X = left, Y = up (surface normal), Z = forward (the character's facing).
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import type { Attachment, AutoFrame, FrozenFrame, PlacementValues } from './model.ts';

type Vec3 = [number, number, number];

const DEG = Math.PI / 180;
const ONE = new Vector3(1, 1, 1);

/** Copy of `m` with its scale removed (translation and rotation only). */
export function withoutScale(m: Matrix4, out = new Matrix4()): Matrix4 {
  const p = new Vector3();
  const q = new Quaternion();
  const s = new Vector3();
  m.decompose(p, q, s);
  return out.compose(p, q, ONE);
}

export function scaleOf(m: Matrix4): Vector3 {
  const p = new Vector3();
  const q = new Quaternion();
  const s = new Vector3();
  m.decompose(p, q, s);
  return s;
}

/** A predefined anchor (§8.1) as a frame: a point local to the target root and the facing around Y. */
export function anchorFrame(position: Vec3, rotationYDeg: number): AutoFrame {
  const a = rotationYDeg * DEG;
  return { position: [...position], normal: [0, 1, 0], forward: [Math.sin(a), 0, Math.cos(a)] };
}

/**
 * The attach frame in the target's unscaled space: the point is scaled with the target (it sits on the scaled
 * surface), the normal transforms like a normal (inverse scale), forward like a direction; then re-orthonormalized.
 * `null` (the floor, or a predefined anchor not resolved yet) is the identity.
 */
export function attachFrameMatrix(frame: AutoFrame | null | undefined, targetScale: Vector3 = ONE, out = new Matrix4()): Matrix4 {
  if (!frame) return out.identity();
  const sx = targetScale.x || 1;
  const sy = targetScale.y || 1;
  const sz = targetScale.z || 1;
  const origin = new Vector3(frame.position[0] * sx, frame.position[1] * sy, frame.position[2] * sz);
  const up = new Vector3(frame.normal[0] / sx, frame.normal[1] / sy, frame.normal[2] / sz);
  if (up.lengthSq() < 1e-12) up.set(0, 1, 0);
  up.normalize();
  const forward = new Vector3(frame.forward[0] * sx, frame.forward[1] * sy, frame.forward[2] * sz);
  forward.addScaledVector(up, -forward.dot(up));
  if (forward.lengthSq() < 1e-10) {
    // Forward parallel to the normal: any perpendicular will do (prefer the target's +Z, else +X).
    forward.set(0, 0, 1).addScaledVector(up, -up.z);
    if (forward.lengthSq() < 1e-10) forward.set(1, 0, 0).addScaledVector(up, -up.x);
  }
  forward.normalize();
  const left = new Vector3().crossVectors(up, forward).normalize();
  return out.makeBasis(left, up, forward).setPosition(origin);
}

/** R(yaw, pitch, roll): yaw around up, then pitch around left, then roll around forward (intrinsic Y-X-Z). */
export function placementQuaternion(rotationDeg: PlacementValues['rotationDeg'], out = new Quaternion()): Quaternion {
  return out.setFromEuler(new Euler(rotationDeg.pitch * DEG, rotationDeg.yaw * DEG, rotationDeg.roll * DEG, 'YXZ'));
}

/** T(offset) × R(yaw, pitch, roll). */
export function placementMatrix(placement: PlacementValues, out = new Matrix4()): Matrix4 {
  const [x, y, z] = placement.offset;
  return out.compose(new Vector3(x, y, z), placementQuaternion(placement.rotationDeg), ONE);
}

/** The world transform the attachment resolves against: the live target, or the frozen one when followTarget is off. */
export function effectiveTarget(attachment: Pick<Attachment, 'followTarget' | 'frozenFrame'>, live: Matrix4, out = new Matrix4()): Matrix4 {
  const frozen = attachment.followTarget ? undefined : attachment.frozenFrame;
  if (!frozen) return out.copy(live);
  return out.compose(new Vector3(...frozen.position), new Quaternion(...frozen.quaternion), new Vector3(...frozen.scale));
}

/** Captures a world matrix as a frozen frame (followTarget off). */
export function freezeFrame(m: Matrix4): FrozenFrame {
  const p = new Vector3();
  const q = new Quaternion();
  const s = new Vector3();
  m.decompose(p, q, s);
  const r = (v: number): number => Math.round(v * 1e6) / 1e6;
  return { position: [r(p.x), r(p.y), r(p.z)], quaternion: [r(q.x), r(q.y), r(q.z), r(q.w)], scale: [r(s.x), r(s.y), r(s.z)] };
}

/** Attachment space in world: targetFrame (scale removed) × attachFrame. The Placement offset is expressed in it. */
export function attachSpace(target: Matrix4, frame: AutoFrame | null | undefined, out = new Matrix4()): Matrix4 {
  const unscaled = withoutScale(target);
  const local = attachFrameMatrix(frame, scaleOf(target));
  return out.multiplyMatrices(unscaled, local);
}

export interface ResolveInput {
  /** The target's world matrix (scale included; it is removed here). Identity for the floor. */
  target: Matrix4;
  /** Attach frame in the target's local space (predefined anchor or autoFrame); null = target origin. */
  frame: AutoFrame | null | undefined;
  placement: PlacementValues;
  /** The body point that touches the surface, in the character's root space (seatPoints.ts). */
  seatPoint: Vec3;
  /** B10: the contact solver's correction in attach-frame space, applied before the Placement offset. */
  contact?: Vec3 | undefined;
}

/** The character's root world matrix (rigid: never scaled). */
export function resolveCharacterRoot(input: ResolveInput, out = new Matrix4()): Matrix4 {
  const space = attachSpace(input.target, input.frame);
  if (input.contact) space.multiply(new Matrix4().makeTranslation(input.contact[0], input.contact[1], input.contact[2]));
  const placed = placementMatrix(input.placement);
  const seat = new Matrix4().makeTranslation(-input.seatPoint[0], -input.seatPoint[1], -input.seatPoint[2]);
  return out.multiplyMatrices(space, placed).multiply(seat);
}

/** Where the seat point lands in world (the gizmo pivot): attachSpace × offset. */
export function pivotWorld(space: Matrix4, offset: Vec3, out = new Vector3()): Vector3 {
  return out.set(offset[0], offset[1], offset[2]).applyMatrix4(space);
}

/** Inverse of pivotWorld: the offset that puts the seat point at a world position (world-space gizmo drags). */
export function offsetFromPivot(space: Matrix4, pivot: Vector3, digits = 4): Vec3 {
  const local = pivot.clone().applyMatrix4(new Matrix4().copy(space).invert());
  const f = 10 ** digits;
  const r = (v: number): number => {
    const x = Math.round(v * f) / f;
    return Object.is(x, -0) ? 0 : x;
  };
  return [r(local.x), r(local.y), r(local.z)];
}

/** Nearest equivalent of `deg` (± k·360°) to `near`, so converted angles never jump a turn (values are unbounded). */
export function unwrapDeg(deg: number, near: number): number {
  return deg + 360 * Math.round((near - deg) / 360);
}

/**
 * Inverse of the placement rotation: the yaw/pitch/roll that give the world orientation `world` in attachment space,
 * each unwrapped toward the previous value.
 */
export function rotationFromWorld(space: Matrix4, world: Quaternion, previous: PlacementValues['rotationDeg']): PlacementValues['rotationDeg'] {
  const spaceQ = new Quaternion();
  space.decompose(new Vector3(), spaceQ, new Vector3());
  const local = spaceQ.invert().multiply(world);
  const e = new Euler().setFromQuaternion(local, 'YXZ');
  const r = (v: number): number => {
    const x = Math.round(v * 100) / 100;
    return Object.is(x, -0) ? 0 : x;
  };
  return {
    yaw: r(unwrapDeg(e.y / DEG, previous.yaw)),
    pitch: r(unwrapDeg(e.x / DEG, previous.pitch)),
    roll: r(unwrapDeg(e.z / DEG, previous.roll)),
  };
}
