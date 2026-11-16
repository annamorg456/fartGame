// Muscle flex (FLESH2, SPEC §39.4): procedural bulges of the muscle regions (livingRegions.ts) driven by the joint
// angles of the current pose: biceps (and a little triceps) with the elbow bend, forearms with a grip, calves when the
// feet point, thighs and glutes under load (squatting, standing up), pecs when the arms come forward, abs when curling
// forward. A clip can add tension (`tension` in its metadata, B9 blocking tool; exertion clips add some). Scaled by the
// Muscle slider and the matching BODY2 sliders. Output: the displacement of every region (m, along the rest normal).
// Pure: no three.js.
import type { BodyParams, Sex } from '../body/params.ts';
import { LIVING_COUNT, type LivingRegion, livingIndex } from './livingRegions.ts';

const DEG = Math.PI / 180;

/** Pose measures (radians) per side [left, right] and of the trunk, computed from the posed skeleton (LivingBody). */
export interface JointAngles {
  /** Elbow bend from straight. */
  elbow: [number, number];
  /** Knee bend from straight. */
  knee: [number, number];
  /** Thigh forward of straight down, in the pelvis frame (+ = flexed, sitting); and out to the side. */
  hipFlex: [number, number];
  hipSpread: [number, number];
  /** Upper arm from straight down in the chest frame (0 = at the side, π/2 = horizontal, π = overhead). */
  armRaise: [number, number];
  /** Upper arm forward (+) or back (−) of the frontal plane. */
  armForward: [number, number];
  /** Upper arm across the chest (horizontal adduction, + = toward the other side). */
  armAcross: [number, number];
  /** Finger curl (middle finger bend from the hand). */
  grip: [number, number];
  /** Foot pointed beyond its rest angle (plantar flexion, +). */
  footPoint: [number, number];
  /** Trunk: chest forward of the pelvis (+ curl, − arch), twist (+ left) and head turn (+ left) / nod (+ down). */
  spineFlex: number;
  spineTwist: number;
  neckYaw: number;
  neckPitch: number;
}

export const NEUTRAL_ANGLES: JointAngles = {
  elbow: [0.6, 0.6], knee: [0.1, 0.1], hipFlex: [0, 0], hipSpread: [0, 0], armRaise: [0.7, 0.7], armForward: [0, 0],
  armAcross: [0, 0], grip: [0.3, 0.3], footPoint: [0, 0], spineFlex: 0, spineTwist: 0, neckYaw: 0, neckPitch: 0,
};

export interface FlexContext {
  /** How much the legs carry the body (1 standing, squatting or kneeling; low when seated or lying). */
  support: number;
  /** Extra tension from the clip (0–1). */
  tension: number;
  /** A stand-up or squat clip is playing (glutes and thighs drive the motion). */
  rising: number;
}

/** Peak displacement (m) of each region at full flex for a neutral body. */
const PEAK: Readonly<Record<string, number>> = {
  biceps: 0.0065, triceps: 0.003, forearm: 0.003, quad: 0.004, calf: 0.0045, glute: 0.0035, pec: 0.003, abs: 0.0022,
};

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const clampUnit = (v: number | undefined): number => Math.min(1, Math.max(-1, Number.isFinite(v) ? (v as number) : 0));

/** Muscle definition of a body: more with Muscle, a little less under more fat. */
export function muscleScale(body: Partial<BodyParams>): number {
  return Math.min(1.9, Math.max(0.3, 1 + 0.75 * clampUnit(body.muscle) - 0.25 * Math.max(0, clampUnit(body.weight))));
}

/** Flex level (0–1) of every muscle family and side. */
export function flexLevels(a: JointAngles, ctx: FlexContext): Partial<Record<LivingRegion, number>> {
  const out: Partial<Record<LivingRegion, number>> = {};
  const tension = Math.min(1, Math.max(0, ctx.tension));
  const support = Math.min(1, Math.max(0, ctx.support));
  ([['l', 0], ['r', 1]] as const).forEach(([side, i]) => {
    const grip = smoothstep(25 * DEG, 85 * DEG, a.grip[i]);
    out[`biceps_${side}`] = Math.min(1, smoothstep(50 * DEG, 135 * DEG, a.elbow[i]) * (0.75 + 0.25 * grip) + 0.35 * tension);
    // Triceps: a straight arm pushing back or down, or tension.
    out[`triceps_${side}`] = Math.min(1, (1 - smoothstep(15 * DEG, 50 * DEG, a.elbow[i])) * smoothstep(0, 35 * DEG, -a.armForward[i]) + 0.4 * tension);
    out[`forearm_${side}`] = Math.min(1, grip + 0.3 * tension);
    out[`calf_${side}`] = Math.min(1, smoothstep(5 * DEG, 35 * DEG, a.footPoint[i]) * (0.6 + 0.4 * support) + 0.25 * tension);
    const squat = smoothstep(25 * DEG, 110 * DEG, a.knee[i]) * support;
    out[`quad_${side}`] = Math.min(1, squat + 0.5 * ctx.rising + 0.3 * tension);
    out[`glute_${side}`] = Math.min(1, smoothstep(35 * DEG, 100 * DEG, a.hipFlex[i]) * support * 0.8 + 0.7 * ctx.rising + 0.25 * tension);
    out[`pec_${side}`] = Math.min(1, smoothstep(25 * DEG, 80 * DEG, a.armForward[i]) * (0.6 + 0.4 * smoothstep(0, 40 * DEG, a.armAcross[i])) + 0.3 * tension);
  });
  out.abs = Math.min(1, smoothstep(8 * DEG, 40 * DEG, a.spineFlex) + 0.3 * tension);
  return out;
}

/**
 * Displacement of every living region (m; LIVING_REGIONS order, breathing entries 0): flex level × peak × muscle
 * scale × the BODY2 slider of that muscle; female pecs bulge less (under the bust).
 */
export function flexOffsets(a: JointAngles, ctx: FlexContext, body: Partial<BodyParams>, sex: Sex, out: Float32Array<ArrayBufferLike> = new Float32Array(LIVING_COUNT)): Float32Array<ArrayBufferLike> {
  out.fill(0);
  const scale = muscleScale(body);
  for (const [region, level] of Object.entries(flexLevels(a, ctx)) as Array<[LivingRegion, number]>) {
    const family = region.replace(/_[lr]$/, '');
    let k = (PEAK[family] ?? 0) * scale;
    if (family === 'calf') k *= 1 + 0.3 * clampUnit(body.calves);
    if (family === 'glute') k *= 1 + 0.25 * clampUnit(body.gluteSize);
    if (family === 'pec' && sex === 'female') k *= 0.35;
    if (family === 'abs') k *= 1 + 0.3 * clampUnit(body.backDefinition);
    out[livingIndex(region)] = level * k;
  }
  return out;
}
