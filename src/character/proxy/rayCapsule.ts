// Ray against a body proxy capsule (PERF8, SPEC §45.8): editor picking tests a character's proxy capsules instead
// of its skinned, morphed meshes (10–25 ms per CPU raycast, three per click). Pure math, no three.js.
import type { Capsule } from './capsules.ts';

type Vec3 = readonly [number, number, number];

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3): [number, number, number] => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** Nearest t ≥ 0 where origin + t·dir (dir normalized) meets the sphere, or null. */
function raySphere(origin: Vec3, dir: Vec3, center: Vec3, r: number): number | null {
  const oc = sub(origin, center);
  const b = dot(oc, dir);
  const c = dot(oc, oc) - r * r;
  const disc = b * b - c;
  if (disc < 0) return null;
  const s = Math.sqrt(disc);
  const t0 = -b - s;
  if (t0 >= 0) return t0;
  const t1 = -b + s;
  return t1 >= 0 ? 0 : null; // origin inside: hit at once
}

/**
 * Distance along a normalized ray to the capsule's surface (0 when the origin is inside), or null on a miss.
 * `margin` widens the radius (forgiving clicks on clothes and hair just outside the body).
 */
export function rayCapsule(origin: Vec3, dir: Vec3, capsule: Capsule, margin = 0): number | null {
  const r = capsule.radius + margin;
  const ab = sub(capsule.b, capsule.a);
  const ao = sub(origin, capsule.a);
  const abab = dot(ab, ab);
  if (abab < 1e-12) return raySphere(origin, dir, capsule.a, r);
  const abd = dot(ab, dir);
  const abao = dot(ab, ao);
  const a = abab - abd * abd;
  const b = abab * dot(ao, dir) - abao * abd;
  const c = abab * dot(ao, ao) - abao * abao - r * r * abab;
  let best: number | null = null;
  if (Math.abs(a) > 1e-12) {
    const disc = b * b - a * c;
    if (disc >= 0) {
      const t = (-b - Math.sqrt(disc)) / a;
      const y = abao + t * abd;
      if (y > 0 && y < abab) {
        if (t >= 0) return t;
        // Behind the origin: the origin may be inside the cylinder.
        if (c <= 0) return 0;
      }
    }
  }
  // The end caps.
  for (const center of [capsule.a, capsule.b]) {
    const t = raySphere(origin, dir, center, r);
    if (t !== null && (best === null || t < best)) best = t;
  }
  return best;
}

/** Nearest capsule hit along the ray, or null. */
export function rayCapsules(origin: Vec3, dir: Vec3, capsules: readonly Capsule[], margin = 0): number | null {
  let best: number | null = null;
  for (const c of capsules) {
    const t = rayCapsule(origin, dir, c, margin);
    if (t !== null && (best === null || t < best)) best = t;
  }
  return best;
}
