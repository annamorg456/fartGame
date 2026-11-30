// Shared state of one Fit layer evaluation (SPEC §43.1, QR1): the character, its seat space and settings at the frame,
// plus the leg fit used by seated characters and riders (keyed mode crossfade, Auto by seat height). No React.
import type { CharacterRuntime } from '../../character/CharacterBuilder.ts';
import type { CharacterEntity, Id, SceneDoc } from '../../document/types.ts';
import { FIT_PARAM_IDS, type FitMode, type FitSettings, type LegMode, modeBlendAt } from '../../interaction/fit/layer.ts';
import {
  blendTargets, chooseLegMode, type LegContext, legDims, type LegJoints, type LegTarget, legTarget, type Side,
} from '../../interaction/fit/legs.ts';
import type { SeatSpace, Support, Vec3 } from '../../interaction/fit/support.ts';
import { faceFoot, flattenFoot, ikChain, jointsAt, liftToes, seatCapsules } from './fitRig.ts';

/** Everything a part of the fit needs about one character at one frame. */
export interface FitContext {
  id: Id;
  entity: CharacterEntity;
  scene: SceneDoc;
  runtime: CharacterRuntime;
  space: SeatSpace;
  settings: FitSettings;
  /** amount × the fade of keyed base-layer blocks. */
  weight: number;
  /** Arms weight factor (0 while an upper-layer block plays): the smaller of `armWeights`. */
  armsWeight: number;
  /** Follow-up #44: per arm (an upper block only fades the arms its clip moves; the other one keeps its rest). */
  armWeights: Record<Side, number>;
  /** How much an upper block moving only the other arm covers each arm: Auto takes it then, resting or not. */
  armsIdle?: Record<Side, number> | undefined;
  /** Body scale (standing height / 1.7). */
  s: number;
  t: number;
}

export const SIDES: readonly Side[] = ['l', 'r'];

export const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The hand holding the clip's prop or (follow-up #44) the Pose tab's chosen hand prop (a book, a phone), if any. */
export function holdingHand(runtime: CharacterRuntime, pose?: { handProp?: string } | null): Side | null {
  const clipHand = runtime.clip?.holds?.hand ?? null;
  const chosen = pose?.handProp;
  if (chosen && chosen !== 'auto' && chosen !== 'none') return clipHand ?? 'r';
  return chosen === 'none' ? null : clipHand;
}

/** Auto arms only take hands that rest (below the chest, near the body); gesturing hands are left to the clip. */
export function restingWeight(wrist: Vec3, chest: Vec3, hip: Vec3, s: number): number {
  const low = 1 - smoothstep(chest[1] - 0.15 * s, chest[1], wrist[1]);
  const near = 1 - smoothstep(0.42 * s, 0.58 * s, dist(wrist, hip));
  return low * near;
}

/** The keyed leg mode at t (crossfading after a key). */
export function modeBlend(ctx: FitContext): { from: FitMode; to: FitMode; w: number } {
  const keys = ctx.scene.timeline.tracks[ctx.id]?.params?.[FIT_PARAM_IDS.mode];
  return modeBlendAt(keys, ctx.t, ctx.settings.mode);
}

export function legJoints(ctx: FitContext, side: Side): LegJoints | null {
  const j = jointsAt(ctx.runtime, ctx.space, [`thigh_${side}`, `calf_${side}`, `foot_${side}`] as const);
  if (!j) return null;
  return { hip: j[`thigh_${side}`], knee: j[`calf_${side}`], ankle: j[`foot_${side}`] };
}

export interface ArmChain {
  shoulder: Vec3;
  elbow: Vec3;
  wrist: Vec3;
  reach: number;
}

export function armJoints(ctx: FitContext, side: Side): ArmChain | null {
  const j = jointsAt(ctx.runtime, ctx.space, [`upperarm_${side}`, `lowerarm_${side}`, `hand_${side}`] as const);
  if (!j) return null;
  const shoulder = j[`upperarm_${side}`];
  const elbow = j[`lowerarm_${side}`];
  const wrist = j[`hand_${side}`];
  return { shoulder, elbow, wrist, reach: dist(elbow, shoulder) + dist(wrist, elbow) };
}

/** Stable 0–1 phase per character (the dangling swing). */
export function phaseOf(id: Id): number {
  let h = 7;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (h % 1000) / 1000;
}

/** IK of one leg onto a target (flat foot when asked; the toes turned up above `toeMinY` when given). */
export function applyLegTarget(ctx: FitContext, side: Side, target: LegTarget, ankleHeight: number, weight = ctx.weight): void {
  ikChain(ctx.runtime, ctx.space, [`thigh_${side}`, `calf_${side}`, `foot_${side}`], target.ankle, target.pole, weight, target.foot);
  if (target.toeDir) faceFoot(ctx.runtime, ctx.space, side, target.toeDir, weight);
  if (target.foot === 'flat') flattenFoot(ctx.runtime, ctx.space, side, ankleHeight - 0.025 * ctx.s, weight);
  if (target.toeMinY !== undefined) liftToes(ctx.runtime, ctx.space, side, target.toeMinY, weight);
}

/** Legs onto the support for the (blended) mode; returns the mode the legs show (Auto resolved). */
export function fitLegs(ctx: FitContext, support: Support): LegMode | null {
  const shinR = seatCapsules(ctx.runtime, ctx.space).get('shin_l')?.r ?? 0.05 * ctx.s;
  const left = legJoints(ctx, 'l');
  if (!left) return null;
  const family = ctx.entity.attachment?.pose ?? 'sit';
  const dims = legDims(left, ctx.s, shinR);
  const resolve = (mode: FitMode): LegMode => {
    if (mode !== 'auto') return mode;
    const seatHeight = support.floorY === null ? Infinity : support.seatY - support.floorY;
    const footRest = support.footRestY === null || support.floorY === null ? null : support.footRestY - support.floorY;
    return chooseLegMode({ hipY: left.hip[1] - support.seatY, seatHeight, footRest, dims, family });
  };
  const blend = modeBlend(ctx);
  const from = resolve(blend.from);
  const to = resolve(blend.to);
  const phase = phaseOf(ctx.id);
  for (const side of SIDES) {
    const leg = side === 'l' ? left : legJoints(ctx, side);
    if (!leg) continue;
    const lctx: LegContext = { side, leg, dims: legDims(leg, ctx.s, shinR), support, t: ctx.t, phase };
    const target = blend.w >= 1 || from === to ? legTarget(to, lctx) : blendTargets(legTarget(from, lctx), legTarget(to, lctx), blend.w);
    applyLegTarget(ctx, side, target, lctx.dims.ankleHeight);
  }
  return blend.w >= 0.5 ? to : from;
}
