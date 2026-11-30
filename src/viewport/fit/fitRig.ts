// Rig access for the Fit layer (SPEC §43.1, QR1): seat space of a placed character (origin on its seat point, axes of
// its root), joint positions in it, two-bone IK onto seat-space targets, spine bends about the seat's left axis and
// flat feet. Works on the live three.js skeleton after the clip pose and the attachment placement. No React.
import { Matrix4, type Object3D, Quaternion, type Skeleton, type SkinnedMesh, Vector3 } from 'three';
import type { CharacterRuntime } from '../../character/CharacterBuilder.ts';
import { restHinge } from '../../interaction/ik/hinge.ts';
import { applyTwoBone, rotateWorld } from '../../interaction/ik/twoBone.ts';
import type { FootMode } from '../../interaction/fit/legs.ts';
import { dirToWorld, type SeatCapsule, type SeatSpace, toSeat, toWorld, type Vec3 } from '../../interaction/fit/support.ts';

const v = new Vector3();
const q = new Quaternion();
const axis = new Vector3();

const vec = (p: Vector3): Vec3 => [p.x, p.y, p.z];

/** Seat space of a character placed by its root group: origin on the seat point (root space), the root's axes. */
export function seatSpaceOf(group: Object3D, seatPoint: Vec3): SeatSpace {
  group.updateWorldMatrix(true, false);
  const origin = vec(v.set(...seatPoint).applyMatrix4(group.matrixWorld));
  const e = group.matrixWorld.elements;
  const norm = (x: number, y: number, z: number): Vec3 => {
    const l = Math.hypot(x, y, z) || 1;
    return [x / l, y / l, z / l];
  };
  return { origin, left: norm(e[0] ?? 1, e[1] ?? 0, e[2] ?? 0), up: norm(e[4] ?? 0, e[5] ?? 1, e[6] ?? 0), forward: norm(e[8] ?? 0, e[9] ?? 0, e[10] ?? 1) };
}

/** A bone's position in seat space, or null when the rig has no such bone. */
export function jointAt(runtime: CharacterRuntime, space: SeatSpace, name: string): Vec3 | null {
  const bone = runtime.boneWorld(name);
  if (!bone) return null;
  return toSeat(space, vec(bone.getWorldPosition(v)));
}

/** Several joints at once; null when any is missing. */
export function jointsAt<K extends string>(runtime: CharacterRuntime, space: SeatSpace, names: readonly K[]): Record<K, Vec3> | null {
  const out = {} as Record<K, Vec3>;
  for (const name of names) {
    const p = jointAt(runtime, space, name);
    if (!p) return null;
    out[name] = p;
  }
  return out;
}

/** Fit arms stop short of a locked elbow (about 16° of flexion at full stretch, follow-up #44)… */
export const ARM_REACH = 0.98;
/** …and of a fully folded one (about 140° of flexion). */
export const ARM_FOLD = 0.35;

const hinges = new WeakMap<Object3D, Map<string, Vector3 | null>>();

/** The bind skeleton of a runtime (its body mesh), or null (no skinned mesh under the root). */
function bindSkeleton(root: Object3D, bone: Object3D): Skeleton | null {
  let found: Skeleton | null = null;
  root.traverse((o) => {
    const mesh = o as SkinnedMesh;
    if (found || !mesh.isSkinnedMesh || !mesh.skeleton) return;
    if (mesh.skeleton.bones.includes(bone as never)) found = mesh.skeleton;
  });
  return found;
}

/** A bone's rest (bind) rotation relative to its parent bone, or null (no bind skeleton, or no such bone). */
function restLocal(runtime: CharacterRuntime, bone: string): Quaternion | null {
  const node = runtime.boneWorld(bone);
  const parent = node?.parent;
  const skeleton = node ? bindSkeleton(runtime.root, node) : null;
  if (!node || !parent || !skeleton) return null;
  const world = (n: Object3D): Quaternion | null => {
    const inverse = skeleton.boneInverses[skeleton.bones.indexOf(n as never)];
    if (!inverse) return null;
    const r = new Quaternion();
    new Matrix4().copy(inverse).invert().decompose(new Vector3(), r, new Vector3());
    return r;
  };
  const a = world(parent);
  const b = world(node);
  return a && b ? a.invert().multiply(b) : null;
}

/**
 * Follow-up #44: turns a hand toward its rest (straight wrist) by w: the idle hand of a one-armed gesture keeps whatever
 * the clip's other base left there, which the Fit then lays down relaxed.
 */
export function relaxHand(runtime: CharacterRuntime, side: 'l' | 'r', w: number): void {
  const hand = runtime.boneWorld(`hand_${side}`);
  const rest = w > 1e-3 ? restLocal(runtime, `hand_${side}`) : null;
  if (!hand || !rest) return;
  hand.quaternion.slerp(rest, Math.min(1, w));
  hand.updateMatrixWorld(true);
}

/**
 * Follow-up #44: the flexion hinge of a chain's middle joint in its upper bone's frame, from the rest (bind) pose of the
 * built-in rig (null for imported humanoids, whose axes are unknown, and rigs without a bind skeleton). Cached per rig.
 */
export function limbHinge(runtime: CharacterRuntime, bones: readonly [string, string, string]): Vector3 | null {
  if (!runtime.limbRig) return null;
  let cache = hinges.get(runtime.root);
  if (!cache) {
    cache = new Map();
    hinges.set(runtime.root, cache);
  }
  const key = bones.join('|');
  if (cache.has(key)) return cache.get(key) ?? null;
  const nodes = bones.map((b) => runtime.boneWorld(b));
  const skeleton = nodes[0] ? bindSkeleton(runtime.root, nodes[0]) : null;
  let hinge: Vector3 | null = null;
  if (skeleton && nodes.every(Boolean)) {
    const rest = nodes.map((n) => {
      const i = skeleton.bones.indexOf(n as never);
      const inverse = i >= 0 ? skeleton.boneInverses[i] : undefined;
      if (!inverse) return null;
      const p = new Vector3();
      const r = new Quaternion();
      new Matrix4().copy(inverse).invert().decompose(p, r, new Vector3());
      return { p, r };
    });
    const [u, l, e] = rest;
    if (u && l && e) hinge = restHinge({ upper: u.r, lower: l.r, a: u.p, b: l.p, c: e.p });
  }
  cache.set(key, hinge);
  return hinge;
}

/**
 * Two-bone IK of a chain onto a seat-space target with a seat-space pole. Follow-up #44: the middle joint bends in its
 * own plane (limbHinge); arms stay between ARM_FOLD and ARM_REACH and their hand follows the forearm; the end bone of
 * a leg per `foot` (default: the clip's world orientation).
 */
export function ikChain(
  runtime: CharacterRuntime, space: SeatSpace, bones: readonly [string, string, string], target: Vec3, pole: Vec3 | null,
  weight: number, foot?: FootMode,
): void {
  const [ua, la, ea] = bones;
  const upper = runtime.boneWorld(ua);
  const lower = runtime.boneWorld(la);
  const end = runtime.boneWorld(ea);
  if (!upper || !lower || !end || weight <= 0) return;
  const arm = ua.startsWith('upperarm');
  const mode = foot ?? (arm ? 'local' : 'keep');
  applyTwoBone(upper, lower, end, toWorld(space, target), weight, {
    pole: pole ? toWorld(space, pole) : undefined, keepEnd: mode === 'local' ? 'local' : 'world', hinge: limbHinge(runtime, bones),
    minReach: arm ? ARM_FOLD : undefined, maxReach: arm ? ARM_REACH : undefined,
  });
}

/** Turns a bone about the seat's left axis by `angle` (rad; positive = the part above moves forward, +z). */
export function bendAboutLeft(runtime: CharacterRuntime, space: SeatSpace, bone: string, angle: number): void {
  const node = runtime.boneWorld(bone);
  if (!node || Math.abs(angle) < 1e-6) return;
  axis.set(...space.left);
  // Rotation about +left by +angle takes up toward forward.
  rotateWorld(node, q.setFromAxisAngle(axis, angle));
}

/**
 * Rolls the pelvis about the seat's left axis through `hips` (seat space) by `angle` (like bendAboutLeft); the thighs
 * keep their world rotation, so the knees and feet stay where they are.
 */
export function leanPelvis(runtime: CharacterRuntime, space: SeatSpace, hips: Vec3, angle: number): void {
  const pelvis = runtime.boneWorld('pelvis');
  const parent = pelvis?.parent;
  if (!pelvis || !parent || Math.abs(angle) < 1e-6) return;
  const turn = new Quaternion().setFromAxisAngle(axis.set(...space.left), angle);
  const pivot = new Vector3(...toWorld(space, hips));
  const at = pelvis.getWorldPosition(new Vector3()).sub(pivot).applyQuaternion(turn).add(pivot);
  const thighs = ['thigh_l', 'thigh_r'].map((n) => runtime.boneWorld(n)).filter((b): b is Object3D => b !== undefined);
  const keep = thighs.map((b) => b.getWorldQuaternion(new Quaternion()));
  rotateWorld(pelvis, turn);
  parent.updateWorldMatrix(true, false);
  pelvis.position.copy(parent.worldToLocal(at));
  pelvis.updateMatrixWorld(true);
  thighs.forEach((b, i) => {
    const parentWorld = b.parent?.getWorldQuaternion(new Quaternion()) ?? new Quaternion();
    b.quaternion.copy(parentWorld.invert().multiply(keep[i]!)).normalize();
    b.updateMatrixWorld(true);
  });
}

/** Rotates a bone so the direction from `pivot` (bone) to `point` turns toward `to` (world rotation, partial by w). */
export function swingToward(node: Object3D, from: Vec3, to: Vec3, w = 1): void {
  const a = new Vector3(...from).normalize();
  const b = new Vector3(...to).normalize();
  if (a.lengthSq() < 1e-12 || b.lengthSq() < 1e-12) return;
  const full = new Quaternion().setFromUnitVectors(a, b);
  rotateWorld(node, new Quaternion().slerp(full, Math.min(1, Math.max(0, w))));
}

/**
 * Flat foot: turns the foot so ankle → ball runs along the floor (its horizontal heading kept), the ball `drop` m
 * below the ankle (sole on the surface), by weight w.
 */
export function flattenFoot(runtime: CharacterRuntime, space: SeatSpace, side: 'l' | 'r', drop: number, w: number): void {
  const foot = runtime.boneWorld(`foot_${side}`);
  const ball = runtime.boneWorld(`ball_${side}`);
  if (!foot || !ball || w <= 0) return;
  const a = jointAt(runtime, space, `foot_${side}`);
  const b = jointAt(runtime, space, `ball_${side}`);
  if (!a || !b) return;
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l = Math.hypot(d[0], d[1], d[2]);
  const h = Math.hypot(d[0], d[2]);
  if (l < 1e-4 || h < 1e-4) return;
  const dy = -Math.min(drop, l * 0.8);
  const k = Math.sqrt(Math.max(0, l * l - dy * dy)) / h;
  const want: Vec3 = [d[0] * k, dy, d[2] * k];
  swingToward(foot, dirToWorld(space, d), dirToWorld(space, want), w);
}

/**
 * Turns a foot that points away from `heading` (seat space, along the floor) toward it, at the ankle: through straight
 * down (the hinge's way, so the sole ends under it), then to the heading. One that points within 90 deg of it is left.
 */
export function faceFoot(runtime: CharacterRuntime, space: SeatSpace, side: 'l' | 'r', heading: Vec3, w: number): void {
  const foot = runtime.boneWorld(`foot_${side}`);
  const along = (): Vec3 | null => {
    const a = jointAt(runtime, space, `foot_${side}`);
    const b = jointAt(runtime, space, `ball_${side}`);
    return a && b ? [b[0] - a[0], b[1] - a[1], b[2] - a[2]] : null;
  };
  const d = along();
  if (!foot || !d || w <= 0 || d[0] * heading[0] + d[2] * heading[2] >= 0) return;
  swingToward(foot, dirToWorld(space, d), dirToWorld(space, [0, -1, 0]), w);
  const down = along();
  if (down) swingToward(foot, dirToWorld(space, down), dirToWorld(space, [heading[0], -0.5, heading[2]]), w);
}

/** Turns a foot up about the ankle (keeping its heading) until the ball is at least at `minY` (seat space), by `w`. */
export function liftToes(runtime: CharacterRuntime, space: SeatSpace, side: 'l' | 'r', minY: number, w: number): void {
  const foot = runtime.boneWorld(`foot_${side}`);
  const a = jointAt(runtime, space, `foot_${side}`);
  const b = jointAt(runtime, space, `ball_${side}`);
  if (!foot || !a || !b || w <= 0 || b[1] >= minY) return;
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l = Math.hypot(d[0], d[1], d[2]);
  const h = Math.hypot(d[0], d[2]);
  if (l < 1e-4 || h < 1e-4) return;
  const dy = Math.min(minY - a[1], l * 0.8);
  const k = Math.sqrt(Math.max(0, l * l - dy * dy)) / h;
  swingToward(foot, dirToWorld(space, d), dirToWorld(space, [d[0] * k, dy, d[2] * k]), w);
}

/** The character's proxy capsules in seat space (by id). */
export function seatCapsules(runtime: CharacterRuntime, space: SeatSpace): Map<string, SeatCapsule> {
  const out = new Map<string, SeatCapsule>();
  for (const c of runtime.proxy.capsules()) out.set(c.id, { a: toSeat(space, c.a), b: toSeat(space, c.b), r: c.radius });
  return out;
}

/** Moves the pelvis by a seat-space offset (the whole body follows). */
export function shiftPelvis(runtime: CharacterRuntime, space: SeatSpace, offset: Vec3): void {
  const pelvis = runtime.boneWorld('pelvis');
  if (!pelvis?.parent || Math.hypot(offset[0], offset[1], offset[2]) < 1e-6) return;
  pelvis.parent.updateWorldMatrix(true, false);
  const world = dirToWorld(space, offset);
  pelvis.getWorldPosition(v).add(axis.set(...world));
  pelvis.position.copy(pelvis.parent.worldToLocal(v));
  pelvis.updateMatrixWorld(true);
}
