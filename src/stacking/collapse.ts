// Stack collapse (SPEC §29.7, S4): the tower falls over, funny not realistic. A collapse is a set of `fall` stack
// events, one per falling member (the base stays: it is the pivot), sharing a `CollapseInfo`. Pure:
//   - the tip: the lowest falling level turns about its anchor point on the base toward the fall direction, ease-in
//     over `tip` seconds (≈ 0.8), then keeps falling at the speed it reached (capped); everyone above rides it;
//   - the fall: from its detach time a member blends over `duration` (0.4 s) from where it rides to its landing spot
//     (position eases in like gravity, a small arc, rotation smoothstep) while its fallen pose blends in;
//   - the fallen pose blend is a derived Base-layer clip block per fall (timeline crossfades are pure functions of t,
//     so scrubbing and rendering show the same frames);
//   - the fallen-pose pool (authored + UAL `Death01` / `Hit_Knockback` endings) with each pose's footprint.
// The landing plan (raycast surfaces) is collapsePlan.ts. Mode 'slide' is the fallback: no tip, everyone slides off.
import type { ClipBlock, StackCollapse, StackEvent, TimelineLayer } from '../animation/timeline/model.ts';

type Vec3 = [number, number, number];

export type CollapseMode = StackCollapse['mode'];

/** Shared by every fall of one collapse (copied onto each fall event; the document's `StackCollapse`). */
export type CollapseInfo = StackCollapse;

export const TIP_DURATION = 0.8;
export const TIP_RANGE = [0.3, 2] as const;
export const TIP_ANGLE_RANGE = [5, 60] as const;
/** The tip keeps accelerating past `tip` up to this angle (degrees) for the members still on. */
export const TIP_CAP_DEG = 75;
/** Blend from riding the stack into the fallen pose at the landing spot (seconds). */
export const FALL_BLEND = 0.4;
/** Detach delays after the tip: each member peels off up to this long after the one above. */
export const MAX_DETACH_DELAY = 0.25;
/** Extra bend of each level above the lowest falling one, as a share of the tip angle (the tower folds a little). */
export const LEVEL_BEND = 0.12;

const DEG = Math.PI / 180;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));
const smooth = (u: number): number => {
  const x = clamp(u, 0, 1);
  return x * x * (3 - 2 * x);
};

/** A fall's blend length (the stack events' hop range, 0.4–0.6 s). */
const blendOf = (d: number): number => clamp(d, 0.4, 0.6);

export const clampTip = (tip: number): number => clamp(tip, TIP_RANGE[0], TIP_RANGE[1]);
export const clampTipAngle = (a: number): number => clamp(a, TIP_ANGLE_RANGE[0], TIP_ANGLE_RANGE[1]);

/** Default tip angle by how tall the stack stands above the pivot (low piles lean less than towers). */
export function defaultTipAngle(heightAbovePivot: number): number {
  return Math.round(18 + 20 * clamp(heightAbovePivot / 1.5, 0, 1));
}

/** The tip angle (degrees) at scene time t: 0 before the collapse, ease-in a·s² over `tip`, then the reached speed. */
export function tipAngle(info: Pick<CollapseInfo, 't' | 'tip' | 'angle' | 'mode'>, t: number): number {
  if (info.mode === 'slide') return 0;
  const dt = t - info.t;
  if (!(dt > 0)) return 0;
  const tip = clampTip(info.tip);
  const a = clampTipAngle(info.angle);
  if (dt <= tip) {
    const s = dt / tip;
    return a * s * s;
  }
  return Math.min(TIP_CAP_DEG, a + ((2 * a) / tip) * (dt - tip));
}

/** Unit fall direction on the floor for a world yaw (degrees). */
export function fallDirection(direction: number): Vec3 {
  const a = direction * DEG;
  return [Math.sin(a), 0, Math.cos(a)];
}

/** The horizontal axis the tower turns about: up × direction (a positive turn tilts "up" toward the direction). */
export function fallAxis(direction: number): Vec3 {
  const a = direction * DEG;
  return [Math.cos(a), 0, -Math.sin(a)];
}

/**
 * Fall placement at progress s (0–1) of the blend: `u` = share of the riding position (ease-in: it drops like
 * gravity), `rot` = share of the riding rotation (smoothstep), `lift` = the arc above the straight path (m).
 */
export function fallPlacement(s: number, height: number): { u: number; rot: number; lift: number } {
  const x = clamp(s, 0, 1);
  return { u: 1 - x * x, rot: 1 - smooth(x), lift: 4 * clamp(height, 0, 1) * x * (1 - x) };
}

/**
 * The fall of `events` (sorted) whose collapse is under way at t and that is still on the stack (tipping or in its
 * blend), or null. Later joins end it.
 */
export function activeFall(events: readonly StackEvent[] | undefined, t: number): (StackEvent & { collapse: CollapseInfo }) | null {
  if (!events?.length) return null;
  let found: (StackEvent & { collapse: CollapseInfo }) | null = null;
  for (const e of events) {
    if (e.kind === 'join' && found && e.t <= t) found = null;
    if (e.kind !== 'fall' || !e.collapse) continue;
    if (e.collapse.t <= t + 1e-9 && t < e.t + blendOf(e.duration)) found = e as StackEvent & { collapse: CollapseInfo };
  }
  return found;
}

/** Fall events of a stack event list. */
export const fallEvents = (events: readonly StackEvent[] | undefined): StackEvent[] => (events ?? []).filter((e) => e.kind === 'fall');

/** Length of a derived fall block with no later join (the rest of any timeline). */
const OPEN_END = 3600;

/**
 * The Base-layer clip blocks that pose a member through its falls: the fallen clip from the detach time, blending in
 * over the fall's duration, held (looping) until a later join of the same member (which blends it out over its hop).
 */
export function fallBlocks(events: readonly StackEvent[] | undefined): ClipBlock[] {
  const sorted = [...(events ?? [])].sort((a, b) => a.t - b.t || a.id.localeCompare(b.id));
  const out: ClipBlock[] = [];
  sorted.forEach((e, i) => {
    if (e.kind !== 'fall' || !e.clipId.startsWith('clip.')) return;
    const next = sorted.slice(i + 1).find((n) => n.kind === 'join');
    const length = next ? Math.max(0.05, next.t + blendOf(next.duration) - e.t) : OPEN_END;
    out.push({
      id: `fall:${e.id}`, clipId: e.clipId, start: e.t, length, speed: 1, offset: 0, weight: 1,
      blendIn: blendOf(e.duration), blendOut: next ? blendOf(next.duration) : 0, loop: true,
    });
  });
  return out;
}

/** The character's layer blocks with its derived fall blocks added to Base (the same object when there are none). */
export function withFallBlocks(
  layers: Partial<Record<TimelineLayer, readonly ClipBlock[]>> | null | undefined, events: readonly StackEvent[] | undefined,
): Partial<Record<TimelineLayer, readonly ClipBlock[]>> | null | undefined {
  const falls = fallBlocks(events);
  if (falls.length === 0) return layers;
  return { ...(layers ?? {}), base: [...(layers?.base ?? []), ...falls] };
}

/** A fallen pose of the pool: its clip and where its body lies in character space (X left, Z forward; metres). */
export interface FallenPose {
  clipId: string;
  posture: 'lie_back' | 'lie_front' | 'lie_side' | 'sit';
  /** Footprint on the floor around the root (both sexes, flesh margin included). */
  footprint: { x: readonly [number, number]; z: readonly [number, number] };
  /** Yaw (radians, atan2(x, z) in character space) the head points to: a falling body lands head first. */
  headYaw: number;
}

/** Footprints measured on the built clips at t = 0 (both bodies), plus ~8 cm. */
export const FALLEN_POSES: readonly FallenPose[] = [
  { clipId: 'clip.fallen_starfish', posture: 'lie_back', footprint: { x: [-0.75, 0.75], z: [-0.95, 1.0] }, headYaw: Math.PI },
  { clipId: 'clip.fallen_face_plant', posture: 'lie_front', footprint: { x: [-0.42, 0.42], z: [-1.05, 0.8] }, headYaw: 0 },
  { clipId: 'clip.fallen_side_curled', posture: 'lie_side', footprint: { x: [-1.02, 0.86], z: [-0.1, 0.72] }, headYaw: -Math.PI / 2 },
  { clipId: 'clip.fallen_sit_dazed', posture: 'sit', footprint: { x: [-0.78, 0.94], z: [-0.08, 0.66] }, headYaw: -Math.PI / 2 },
  { clipId: 'clip.fallen_knocked_out', posture: 'lie_back', footprint: { x: [-0.62, 0.5], z: [-1.28, 0.97] }, headYaw: Math.PI },
  { clipId: 'clip.fallen_knockback', posture: 'lie_back', footprint: { x: [-0.53, 0.42], z: [-0.76, 1.03] }, headYaw: Math.PI },
];

/** True for a clip of the fallen-pose pool. */
export const isFallenClip = (clipId: string): boolean => FALLEN_POSES.some((p) => p.clipId === clipId);
