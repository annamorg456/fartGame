// Seat points (SPEC §33.1): the body point that touches the surface for each attachment pose family, measured on the
// posed, morphed body at clip time 0 so every body shape is compensated. Pure: the runtime (measure.ts) gathers the
// inputs in the character's root space (Y up, Z forward); this file decides the point.
//   sit family → pelvis (clip seat point), lowered to the lowest `seat` marker under it
//   lay-back → back (clip seat point), lowered to the lowest `back` marker under it
//   crouch-inside, kneel → the clip seat point at the lowest point of the body: a squat rests on its soles, a kneel on
//     the knee on the ground (follow-up #44: they were put down by the buttocks and the raised knee, which sank the feet
//     33–44 cm and the kneeling leg 36–44 cm through the floor)
//   lay-front, lay-side → chest, hip side (clip seat points) at the lowest point of the trunk: prone and side-lying
//     bodies rest on the trunk, not on the upward-facing seat/back markers nor on a limb (follow-up #44)
//   stand-on → feet midpoint (foot markers), lean → shoulder blades (rearmost `back` marker at the clip point's height)
// restingLow() is the same rule for the contact solver (contactSolver.ts), so predefined anchors and auto frames agree.
import type { AttachmentPose } from './model.ts';

type Vec3 = [number, number, number];

export interface SeatInputs {
  /** The clip's seat point (bone + offset, §30.3) on the posed skeleton, or null when the clip has none. */
  clipPoint: Vec3 | null;
  /** Pelvis joint (fallback). */
  pelvis: Vec3 | null;
  /** Skinned + morphed marker vertices by marker set name ('seat', 'back', 'foot_l', 'foot_r', …). */
  markers: Readonly<Record<string, ReadonlyArray<Vec3>>>;
  /** Knee joints (calf bone heads), for the contact solver's seat-depth limit; absent on rigs without them. */
  knees?: ReadonlyArray<Vec3>;
  /** Follow-up #44: the lowest point of the skinned, morphed body (crouching and kneeling rest on it). */
  lowest?: Vec3 | null;
  /** Follow-up #44: the lowest point of the trunk (pelvis, spine, clavicles; prone and side-lying bodies rest on it). */
  trunkLowest?: Vec3 | null;
  /** Follow-up #44: the neck joint (neck_01); a lying anchor with a backrest puts it on that plane (the head boxes). */
  neck?: Vec3 | null;
}

/** Horizontal radius around the clip point within which `seat` / `back` markers count as "under it". */
const UNDER_RADIUS = 0.25;
/** Vertical band around the clip point for the lean contact (shoulder blades). */
const LEAN_BAND = 0.15;
/** Lean fallback without a clip point: shoulder blades relative to the pelvis. */
const LEAN_FALLBACK: Vec3 = [0, 0.45, -0.12];

const SIT_FAMILY: ReadonlySet<AttachmentPose> = new Set(['sit', 'sit-cross-legged', 'sit-legs-dangling']);
/** Families that rest on the lowest point of the whole body (soles, a knee). */
export const GROUND_FAMILY: ReadonlySet<AttachmentPose> = new Set(['crouch-inside', 'kneel']);
/** Families that rest on the lowest point of the trunk. */
export const TRUNK_FAMILY: ReadonlySet<AttachmentPose> = new Set(['lay-front', 'lay-side']);

const round = (v: number): number => {
  const r = Math.round(v * 10000) / 10000;
  return Object.is(r, -0) ? 0 : r;
};
const roundVec = (v: Vec3): Vec3 => [round(v[0]), round(v[1]), round(v[2])];

function lowestUnder(points: ReadonlyArray<Vec3> | undefined, base: Vec3, radius: number): number | null {
  let lowest: number | null = null;
  for (const p of points ?? []) {
    if (Math.hypot(p[0] - base[0], p[2] - base[2]) > radius) continue;
    if (lowest === null || p[1] < lowest) lowest = p[1];
  }
  return lowest;
}

/** The lowest height over several point sets (null when they are all empty). */
export function lowestOf(sets: ReadonlyArray<ReadonlyArray<Vec3> | undefined>): number | null {
  let y: number | null = null;
  for (const set of sets) for (const p of set ?? []) if (y === null || p[1] < y) y = p[1];
  return y;
}

function centroid(points: ReadonlyArray<Vec3>): Vec3 {
  const sum: Vec3 = [0, 0, 0];
  for (const p of points) {
    sum[0] += p[0];
    sum[1] += p[1];
    sum[2] += p[2];
  }
  const n = Math.max(1, points.length);
  return [sum[0] / n, sum[1] / n, sum[2] / n];
}

/**
 * The height (root space) of the body part a family rests on, the contact solver's rule: sit families the lowest
 * `seat` marker; lay-back the lowest `seat` or `back` marker (the heels and the head do not lift the body); crouch and
 * kneel the lowest point of the body (else the soles); prone and side-lying the lowest point of the trunk (else the
 * seat and back markers). Null when nothing was measured (imported rigs without markers) or the family has no rule.
 */
export function restingLow(pose: AttachmentPose, inputs: Pick<SeatInputs, 'markers' | 'lowest' | 'trunkLowest'>): number | null {
  const { markers } = inputs;
  if (SIT_FAMILY.has(pose)) return lowestOf([markers.seat]);
  if (pose === 'lay-back') return lowestOf([markers.seat, markers.back]);
  if (GROUND_FAMILY.has(pose)) return inputs.lowest?.[1] ?? lowestOf([markers.foot_l, markers.foot_r]);
  if (TRUNK_FAMILY.has(pose)) return inputs.trunkLowest?.[1] ?? lowestOf([markers.seat, markers.back]);
  return null;
}

/** The seat point of a pose family, in the character's root space. */
export function seatPoint(pose: AttachmentPose, inputs: SeatInputs): Vec3 {
  const { clipPoint, pelvis, markers } = inputs;
  if (pose === 'stand-on') {
    const left = markers.foot_l ?? [];
    const right = markers.foot_r ?? [];
    if (left.length > 0 && right.length > 0) {
      const a = centroid(left);
      const b = centroid(right);
      const lowest = Math.min(...left.map((p) => p[1]), ...right.map((p) => p[1]));
      return roundVec([(a[0] + b[0]) / 2, lowest, (a[2] + b[2]) / 2]);
    }
    // Without markers: centered under the root, at the clip's sole height (the root already stands on its soles).
    return roundVec([0, clipPoint ? clipPoint[1] : 0, 0]);
  }
  if (pose === 'lean') {
    const base: Vec3 = clipPoint ?? (pelvis ? [pelvis[0] + LEAN_FALLBACK[0], pelvis[1] + LEAN_FALLBACK[1], pelvis[2] + LEAN_FALLBACK[2]] : [0, 1.3, -0.12]);
    let rearmost: number | null = null;
    for (const p of markers.back ?? []) {
      if (Math.abs(p[1] - base[1]) > LEAN_BAND) continue;
      if (rearmost === null || p[2] < rearmost) rearmost = p[2];
    }
    return roundVec([base[0], base[1], rearmost ?? base[2]]);
  }
  const base: Vec3 = clipPoint ?? pelvis ?? [0, 0.9, 0];
  if (SIT_FAMILY.has(pose)) {
    const y = lowestUnder(markers.seat, base, UNDER_RADIUS);
    return roundVec([base[0], y ?? base[1], base[2]]);
  }
  if (pose === 'lay-back') {
    const y = lowestUnder(markers.back, base, UNDER_RADIUS);
    return roundVec([base[0], y ?? base[1], base[2]]);
  }
  if (GROUND_FAMILY.has(pose) || TRUNK_FAMILY.has(pose)) return roundVec([base[0], restingLow(pose, inputs) ?? base[1], base[2]]);
  return roundVec(base);
}
