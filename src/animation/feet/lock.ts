// Foot lock solving (SPEC §43.2, QR2): the math between the foot plan and the leg IK. A locked or stepping foot's
// ankle target is the clip's own ankle plus the plan's correction (plan.ts footCorrection) and the ground lift
// (ground.ts); when a target is out of the leg's reach the pelvis drops just enough (never more than MAX_HIP_DROP),
// one foot in the air shifts the pelvis toward the standing foot (the centre of mass over the supporting foot), and
// a turned foot turns its knee half as far so the leg does not twist. Pure (plain tuples).

export type Vec3 = [number, number, number];

/** The pelvis never drops more than this (× body scale) to reach a locked foot. */
export const MAX_HIP_DROP = 0.08;
/** Reach used for the hip drop: a nearly straight leg (fraction of thigh + shin). */
export const REACH_FRACTION = 0.985;
/** Sideways weight shift toward the standing foot at the middle of a step (m × scale). */
export const STEP_SHIFT = 0.022;

/** World ankle target of a foot: its clip position moved by the correction (world x/z) and lifted (y). */
export function ankleTarget(ankle: Vec3, correction: { dx: number; dz: number; lift: number }, ground: number): Vec3 {
  return [ankle[0] + correction.dx, ankle[1] + correction.lift + ground, ankle[2] + correction.dz];
}

/** An ankle turned about a world vertical axis through `pivot` by `yaw` (radians; +yaw = counter-clockwise from above). */
export function turnAbout(p: Vec3, pivot: Vec3, yaw: number): Vec3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const x = p[0] - pivot[0];
  const z = p[2] - pivot[2];
  return [pivot[0] + x * c + z * s, p[1], pivot[2] - x * s + z * c];
}

/**
 * How far the pelvis must drop (m, ≥ 0) so every ankle target is within reach of its hip: for a hip H and a target T
 * at horizontal distance h, the drop d solves |H − d·up − T| = reach. Unreachable sideways (h ≥ reach) is ignored
 * (the IK clamps the leg); the result is limited to `max`.
 */
export function hipDrop(legs: ReadonlyArray<{ hip: Vec3; target: Vec3; reach: number; weight: number }>, max: number): number {
  let drop = 0;
  for (const leg of legs) {
    if (leg.weight <= 1e-3) continue;
    const r = leg.reach * REACH_FRACTION;
    const h = Math.hypot(leg.hip[0] - leg.target[0], leg.hip[2] - leg.target[2]);
    if (h >= r) continue;
    const v = leg.hip[1] - leg.target[1];
    const need = v - Math.sqrt(r * r - h * h);
    if (need > 0) drop = Math.max(drop, need * Math.min(1, leg.weight));
  }
  return Math.min(drop, Math.max(0, max));
}

/**
 * Sideways pelvis shift (m, along the body's left axis; + = left) while one foot steps: toward the standing foot,
 * a sine over the step. Both stepping or none: 0.
 */
export function stepShift(stepping: { l: number; r: number }, scale: number): number {
  const l = stepping.l > 0 && stepping.l < 1 ? Math.sin(Math.PI * stepping.l) : 0;
  const r = stepping.r > 0 && stepping.r < 1 ? Math.sin(Math.PI * stepping.r) : 0;
  // The left foot in the air puts the weight on the right foot (shift right, negative), and the other way round.
  return (r - l) * STEP_SHIFT * scale;
}

/** The knee pole of a leg whose foot turned by `yaw`: the knee point turned about the hip's vertical by half of it. */
export function kneePole(hip: Vec3, knee: Vec3, yaw: number): Vec3 {
  return turnAbout(knee, hip, yaw * 0.5);
}
