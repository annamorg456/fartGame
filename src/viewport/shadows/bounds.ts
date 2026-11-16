// Character bounds for the shadow passes (PERF2, SPEC §45.2): a sphere around the posed bones, padded so flesh, soft
// tissue, garments, hair and hats lie inside it. Pure.
import { Sphere, Vector3 } from 'three';

/** Padding around the posed bones (m). */
export const BONE_BOUNDS_PADDING = 0.4;

const min = new Vector3();
const max = new Vector3();

/**
 * Pure: the sphere around the first `count` points (centre of their box, radius to the farthest point) grown by
 * `padding`.
 */
export function boundsOfPoints(points: readonly Vector3[], count: number, padding: number, into = new Sphere()): Sphere {
  const n = Math.min(count, points.length);
  if (n === 0) return into.makeEmpty();
  min.set(Infinity, Infinity, Infinity);
  max.set(-Infinity, -Infinity, -Infinity);
  for (let i = 0; i < n; i++) {
    min.min(points[i]!);
    max.max(points[i]!);
  }
  into.center.addVectors(min, max).multiplyScalar(0.5);
  let r2 = 0;
  for (let i = 0; i < n; i++) r2 = Math.max(r2, into.center.distanceToSquared(points[i]!));
  into.radius = Math.sqrt(r2) + padding;
  return into;
}
