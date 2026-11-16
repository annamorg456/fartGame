// The ragdoll's self-collision (ANQ3, SPEC §44.6; pose review, follow-up #45): the elbows and wrists stay out of the
// trunk (pelvis–chest and chest–neck capsules) and the thighs, so a limp arm lands on the belly or the lap instead of
// passing through it. A point–capsule contact pushes the point out and the capsule's ends back by their inverse masses.
// A point that starts closer (hands resting on the belly) keeps its start distance as its clearance. Pure.
import { P, POINT_RADII } from './points.ts';

/** The body's capsules: [a, b, radius (m)]. */
export const CAPSULES: ReadonlyArray<readonly [number, number, number]> = [
  [P.pelvis, P.chest, 0.115], [P.chest, P.neck, 0.1], [P.hip_l, P.knee_l, 0.07], [P.hip_r, P.knee_r, 0.07],
];
/** The points kept out of them: the arms. */
export const COLLIDERS: readonly number[] = [P.elbow_l, P.wrist_l, P.elbow_r, P.wrist_r];

/** Scratch of `closest`: the share t (0 at a, 1 at b) of the closest point on a–b, the distance and the offset to p. */
const hit = { t: 0, d: 0, nx: 0, ny: 0, nz: 0 };

/** The closest point on segment a–b to point p, into `hit` (no allocation: it runs 16 times a solver pass). */
function closest(x: ArrayLike<number>, p: number, a: number, b: number): typeof hit {
  const ax = x[a * 3]!;
  const ay = x[a * 3 + 1]!;
  const az = x[a * 3 + 2]!;
  const ux = x[b * 3]! - ax;
  const uy = x[b * 3 + 1]! - ay;
  const uz = x[b * 3 + 2]! - az;
  const uu = ux * ux + uy * uy + uz * uz;
  const px = x[p * 3]! - ax;
  const py = x[p * 3 + 1]! - ay;
  const pz = x[p * 3 + 2]! - az;
  const t = uu > 1e-12 ? Math.min(1, Math.max(0, (px * ux + py * uy + pz * uz) / uu)) : 0;
  hit.t = t;
  hit.nx = px - ux * t;
  hit.ny = py - uy * t;
  hit.nz = pz - uz * t;
  hit.d = Math.hypot(hit.nx, hit.ny, hit.nz);
  return hit;
}

/** Clearance (m) of every collider from every capsule's axis: the contact distance, or the start's when closer. */
export function selfClearances(x0: ArrayLike<number>): Float64Array {
  const out = new Float64Array(COLLIDERS.length * CAPSULES.length);
  COLLIDERS.forEach((p, i) => CAPSULES.forEach(([a, b, r], k) => {
    out[i * CAPSULES.length + k] = Math.min(r + POINT_RADII[p]!, closest(x0, p, a, b).d);
  }));
  return out;
}

/** One pass: each collider inside a capsule's clearance is pushed out, the capsule's ends back (in place). */
export function solveSelfCollision(x: Float64Array, inv: ArrayLike<number>, clearance: ArrayLike<number>): void {
  COLLIDERS.forEach((p, i) => CAPSULES.forEach(([a, b], k) => {
    const want = clearance[i * CAPSULES.length + k]!;
    const { t, d, nx, ny, nz } = closest(x, p, a, b);
    if (d >= want || d < 1e-6) return;
    const wp = inv[p]!;
    const wa = inv[a]! * (1 - t);
    const wb = inv[b]! * t;
    const k2 = (want - d) / (d * (wp + wa * (1 - t) + wb * t));
    const n = [nx, ny, nz];
    for (let c = 0; c < 3; c++) {
      x[p * 3 + c] = x[p * 3 + c]! + n[c]! * k2 * wp;
      x[a * 3 + c] = x[a * 3 + c]! - n[c]! * k2 * wa;
      x[b * 3 + c] = x[b * 3 + c]! - n[c]! * k2 * wb;
    }
  }));
}

/** QA and tests: the deepest any collider is inside a capsule's contact distance (m, 0 = none). */
export function selfPenetration(x: ArrayLike<number>): number {
  let worst = 0;
  for (const p of COLLIDERS) {
    for (const [a, b, r] of CAPSULES) worst = Math.max(worst, r + POINT_RADII[p]! - closest(x, p, a, b).d);
  }
  return worst;
}
