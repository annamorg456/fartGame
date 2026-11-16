// Lift out of clipping (SPEC §33.2, ATT2): push an attached character along the attach normal in 1 cm steps until no
// body proxy capsule (§28.3) intersects the target, up to 1 m. The target is a mesh (capsule-vs-triangle shapecast with
// three-mesh-bvh) or another character's capsules (capsule-vs-capsule). The push is added to the Placement offset by the
// caller, so it stays editable and undoes in one step. three.js + three-mesh-bvh, no React, no scene lookups.
import { Box3, Line3, Matrix4, type Mesh, Vector3 } from 'three';
import { ExtendedTriangle, MeshBVH } from 'three-mesh-bvh';
import type { Capsule } from '../../character/proxy/capsules.ts';

type Vec3 = [number, number, number];

export const LIFT_STEP = 0.01;
export const LIFT_MAX = 1;
/** Contacts shallower than this do not count (a seated body rests 1 cm into the cushion, §8.3). */
export const LIFT_TOLERANCE = 0.012;

/**
 * The smallest push (multiple of `step`, up to `max`) at which nothing collides: 0 when nothing collides now, null when
 * it still collides at `max`.
 */
export function liftDistance(collidesAt: (push: number) => boolean, step = LIFT_STEP, max = LIFT_MAX): number | null {
  const steps = Math.round(max / step);
  for (let i = 0; i <= steps; i++) {
    const push = Math.round(i * step * 10000) / 10000;
    if (!collidesAt(push)) return push;
  }
  return null;
}

/** Shortest distance between segments [a0, a1] and [b0, b1]. */
export function segmentDistance(a0: Vec3, a1: Vec3, b0: Vec3, b1: Vec3): number {
  const d1 = new Vector3(a1[0] - a0[0], a1[1] - a0[1], a1[2] - a0[2]);
  const d2 = new Vector3(b1[0] - b0[0], b1[1] - b0[1], b1[2] - b0[2]);
  const r = new Vector3(a0[0] - b0[0], a0[1] - b0[1], a0[2] - b0[2]);
  const a = d1.dot(d1);
  const e = d2.dot(d2);
  const f = d2.dot(r);
  let s = 0;
  let t = 0;
  const clamp = (v: number): number => Math.min(1, Math.max(0, v));
  if (a <= 1e-12 && e <= 1e-12) return r.length();
  if (a <= 1e-12) {
    t = clamp(f / e);
  } else {
    const c = d1.dot(r);
    if (e <= 1e-12) {
      s = clamp(-c / a);
    } else {
      const b = d1.dot(d2);
      const denom = a * e - b * b;
      s = denom > 1e-12 ? clamp((b * f - c * e) / denom) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a);
      }
    }
  }
  const p = new Vector3(a0[0], a0[1], a0[2]).addScaledVector(d1, s);
  const q = new Vector3(b0[0], b0[1], b0[2]).addScaledVector(d2, t);
  return p.distanceTo(q);
}

const shifted = (c: Capsule, by: Vec3): Capsule => ({
  ...c, a: [c.a[0] + by[0], c.a[1] + by[1], c.a[2] + by[2]], b: [c.b[0] + by[0], c.b[1] + by[1], c.b[2] + by[2]],
});

/** True when two capsules overlap by more than `tolerance`. */
export function capsulesOverlap(c: Capsule, other: Capsule, tolerance = LIFT_TOLERANCE): boolean {
  return segmentDistance(c.a, c.b, other.a, other.b) < c.radius + other.radius - tolerance;
}

const bvhCache = new WeakMap<object, MeshBVH>();

function bvhOf(mesh: Mesh): MeshBVH {
  const geometry = mesh.geometry;
  const own = (geometry as { boundsTree?: MeshBVH }).boundsTree;
  if (own) return own;
  let bvh = bvhCache.get(geometry);
  if (!bvh) {
    bvh = new MeshBVH(geometry);
    bvhCache.set(geometry, bvh);
  }
  return bvh;
}

const tri = new ExtendedTriangle();
const segment = new Line3();
const inverse = new Matrix4();
const box = new Box3();

/** True when the capsule penetrates the mesh (world space, any scale) deeper than `tolerance`. */
export function capsuleHitsMesh(c: Capsule, mesh: Mesh, tolerance = LIFT_TOLERANCE): boolean {
  const reach = c.radius - tolerance;
  if (reach <= 0) return false;
  mesh.updateWorldMatrix(true, false);
  const world = mesh.matrixWorld;
  inverse.copy(world).invert();
  segment.start.set(...c.a);
  segment.end.set(...c.b);
  // The capsule's world box in the mesh's local space (conservative), to prune BVH nodes.
  box.makeEmpty().expandByPoint(segment.start).expandByPoint(segment.end).expandByScalar(reach).applyMatrix4(inverse);
  return bvhOf(mesh).shapecast({
    intersectsBounds: (bounds) => bounds.intersectsBox(box),
    intersectsTriangle: (triangle) => {
      tri.a.copy(triangle.a).applyMatrix4(world);
      tri.b.copy(triangle.b).applyMatrix4(world);
      tri.c.copy(triangle.c).applyMatrix4(world);
      tri.needsUpdate = true;
      return tri.closestPointToSegment(segment) < reach;
    },
  });
}

export interface LiftTargets {
  meshes?: readonly Mesh[];
  capsules?: readonly Capsule[];
}

/** True when any capsule, pushed by `by` (world), clips the targets. */
export function clipsAt(capsules: readonly Capsule[], targets: LiftTargets, by: Vec3, tolerance = LIFT_TOLERANCE): boolean {
  for (const c of capsules) {
    const moved = shifted(c, by);
    for (const other of targets.capsules ?? []) if (capsulesOverlap(moved, other, tolerance)) return true;
    for (const mesh of targets.meshes ?? []) if (capsuleHitsMesh(moved, mesh, tolerance)) return true;
  }
  return false;
}

/**
 * How far to push along `normal` (world, unit) so no capsule clips the targets: 0 when nothing clips now, null when it
 * still clips after `max`.
 */
export function liftOutOfClipping(capsules: readonly Capsule[], targets: LiftTargets, normal: Vec3, step = LIFT_STEP, max = LIFT_MAX): number | null {
  const l = Math.hypot(normal[0], normal[1], normal[2]) || 1;
  const n: Vec3 = [normal[0] / l, normal[1] / l, normal[2] / l];
  return liftDistance((push) => clipsAt(capsules, targets, [n[0] * push, n[1] * push, n[2] * push]), step, max);
}
