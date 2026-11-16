// Foot plan (SPEC §43.2, QR2): where each foot of a free-standing character is planted over the timeline, so feet
// stay put while they carry weight. A deterministic walk over a 30 Hz grid of the scene, from the root path (the
// character's transform keys) and what the base layer does at each time (FootMode: standing or walking clips, their
// contact windows, the walk model's stride offsets):
//   - a foot that lands is locked where its model pose is (the root at that time, the stance width, the walk's
//     forward offset), so the lock adds nothing while the clip and the path agree;
//   - while it stays locked the root may move or turn under it (a weight shift, a turn, a mismatched walk): the lock
//     keeps the foot's world place and heading and the leg IK follows (lock.ts);
//   - standing, a locked foot that falls more than STEP_DIST or STEP_YAW behind its model steps there (0.3 s, an
//     arc of STEP_LIFT), one foot at a time, the foot on the side of the turn first: turning on the spot steps
//     instead of spinning on fixed feet (more than 45° of facing change takes at least one step per foot), a walk's
//     stop brings the trailing foot alongside, and once the root is still a smaller error settles with one more step;
//   - while walking the clip lifts the feet itself (contacts); a lock that would stretch the leg is let go.
// The runtime adds (lock − model) to the clip's own foot: footCorrection(). Pure.
import { FEET, type FootSide } from './contacts.ts';
import type { RootPathFn, RootPose } from './walk.ts';

/** A foot's place on the ground: world x, z and heading (radians about +Y). */
export interface FootPose {
  x: number;
  z: number;
  yaw: number;
}

/** What the base layer does at a time (built by the viewport from the blocks and the clip metadata). */
export interface FootMode {
  /** 0–1: share of standing and walking clips in the base (0 = sitting, lying, attached, falling: no plan). */
  weight: number;
  /** 0–1: share of walk clips. */
  walk: number;
  /** The dominant standing/walking clip's contacts at its clip time. */
  planted: Record<FootSide, boolean>;
  /**
   * Walk model: forward offset (m, root frame) of each planted foot from the hip line: the clip's own speed ·
   * (left − since) / 2 (an in-place walk slides the planted foot back at its speed, centred under the hips).
   */
  offset: Record<FootSide, number>;
}

export interface FootPlanInput {
  start: number;
  end: number;
  path: RootPathFn;
  mode: (t: number) => FootMode;
  /** Half the stance width (m): the feet's sideways offset from the root's centre line. */
  halfWidth: number;
  /** Body size (1 = 1.7 m). */
  scale: number;
  /** Grid rate (Hz). */
  rate?: number;
}

export type FootSegment =
  /** `release`: the correction (lock − model) when a lock let go, faded out over RELEASE_FADE_S. */
  | { kind: 'free'; t0: number; t1: number; release?: { dx: number; dz: number; dyaw: number } }
  | { kind: 'lock'; t0: number; t1: number; pose: FootPose }
  | { kind: 'step'; t0: number; t1: number; from: FootPose; to: FootPose };

export type FootPlan = Record<FootSide, FootSegment[]>;

/** A standing foot further than this (× scale) from its model steps. */
export const STEP_DIST = 0.12;
/** A standing foot turned further than this from the body steps (radians; 40° so a 45° turn steps). */
export const STEP_YAW = (40 * Math.PI) / 180;
/** Once the root is still, smaller errors settle with one more step. */
export const SETTLE_DIST = 0.06;
export const SETTLE_YAW = (18 * Math.PI) / 180;
/** Step length (s), lift (m × scale), and the pause before the other foot may go. */
export const STEP_S = 0.3;
export const STEP_LIFT = 0.055;
export const STEP_GAP_S = 0.04;
/** A lock never twists a foot further than this from the body, nor drags it further than MAX_DRAG (× scale). */
export const MAX_TWIST = (50 * Math.PI) / 180;
export const MAX_DRAG = 0.16;
/** Step destinations lead the root by this long (s), so a foot lands ahead of a turn still going on. */
export const STEP_LEAD_S = 0.15;
/** A walking lock is let go past this distance (m × scale): the clip's own swing takes over. */
export const WALK_RELEASE = 0.3;
/** A released lock fades out over this long. */
export const RELEASE_FADE_S = 0.1;
/** The root is still below this speed (m/s) and turn rate (rad/s) for STILL_S. */
/**
 * Follow-up #45: a root that jumps this far (m × scale) or turns this much (rad) between two grid samples is a teleport
 * under a cut (two transform keys one frame apart): the planted feet re-anchor where the model has them now instead of
 * being dragged from the old place and stepping over (knees hyperextended, ankles rolled for half a second). A run
 * moves 0.09 m and a quick turn on the spot 15° per 30 Hz sample.
 */
export const JUMP_DIST = 0.5;
export const JUMP_YAW = (60 * Math.PI) / 180;
const STILL_SPEED = 0.05;
const STILL_TURN = 0.25;
const STILL_S = 0.3;

export const wrapAngle = (a: number): number => {
  let v = a % (2 * Math.PI);
  if (v > Math.PI) v -= 2 * Math.PI;
  if (v < -Math.PI) v += 2 * Math.PI;
  return v;
};

/** A root-frame point (x left, z forward) in the world. */
export function rootToWorld(root: RootPose, lx: number, lz: number): { x: number; z: number } {
  const c = Math.cos(root.yaw);
  const s = Math.sin(root.yaw);
  return { x: root.x + lx * c + lz * s, z: root.z - lx * s + lz * c };
}

/** The model pose of a foot: where the clip puts it with the root at `root` (stance width, walk offset). */
export function modelPose(root: RootPose, side: FootSide, halfWidth: number, mode: FootMode): FootPose {
  const lx = side === 'l' ? halfWidth : -halfWidth;
  const p = rootToWorld(root, lx, mode.offset[side] * mode.walk);
  return { x: p.x, z: p.z, yaw: root.yaw };
}

const poseError = (a: FootPose, b: FootPose): { d: number; yaw: number } => ({ d: Math.hypot(a.x - b.x, a.z - b.z), yaw: Math.abs(wrapAngle(a.yaw - b.yaw)) });

type State =
  | { kind: 'free'; since: number; release?: { dx: number; dz: number; dyaw: number } }
  | { kind: 'lock'; since: number; pose: FootPose }
  | { kind: 'step'; since: number; until: number; from: FootPose; to: FootPose };

/** Plans both feet over [start, end]. */
export function planFeet(input: FootPlanInput): FootPlan {
  const rate = input.rate ?? 30;
  const dt = 1 / rate;
  const n = Math.max(1, Math.ceil((input.end - input.start) * rate));
  const plan: FootPlan = { l: [], r: [] };
  const state: Record<FootSide, State> = { l: { kind: 'free', since: input.start }, r: { kind: 'free', since: input.start } };
  const lastStepEnd: Record<FootSide, number> = { l: -Infinity, r: -Infinity };
  let stillSince = input.start;
  let prevRoot = input.path(input.start);
  let wasWalking: boolean | null = null;
  const lastModel: Record<FootSide, FootPose | null> = { l: null, r: null };
  /** A lock lets go: the free state remembers the correction it had (against the last planted model). */
  const release = (side: FootSide, t: number): void => {
    const s = state[side];
    const m = lastModel[side];
    const r = s.kind === 'lock' && m ? { dx: s.pose.x - m.x, dz: s.pose.z - m.z, dyaw: wrapAngle(s.pose.yaw - m.yaw) } : undefined;
    close(side, t);
    state[side] = r ? { kind: 'free', since: t, release: r } : { kind: 'free', since: t };
  };
  const close = (side: FootSide, t: number): void => {
    const s = state[side];
    if (t - s.since < 1e-9) return;
    if (s.kind === 'free') plan[side].push({ kind: 'free', t0: s.since, t1: t, ...(s.release ? { release: s.release } : {}) });
    else if (s.kind === 'lock') plan[side].push({ kind: 'lock', t0: s.since, t1: t, pose: s.pose });
    else plan[side].push({ kind: 'step', t0: s.since, t1: t, from: s.from, to: s.to });
  };
  for (let i = 0; i <= n; i++) {
    const t = Math.min(input.end, input.start + i * dt);
    const root = input.path(t);
    const mode = input.mode(t);
    if (i > 0) {
      const speed = Math.hypot(root.x - prevRoot.x, root.z - prevRoot.z) / dt;
      const turn = Math.abs(wrapAngle(root.yaw - prevRoot.yaw)) / dt;
      if (speed > STILL_SPEED || turn > STILL_TURN) stillSince = t;
    }
    const turning = wrapAngle(root.yaw - prevRoot.yaw);
    const jumped = i > 0 && (Math.hypot(root.x - prevRoot.x, root.z - prevRoot.z) > JUMP_DIST * input.scale || Math.abs(turning) > JUMP_YAW);
    prevRoot = root;
    const on = mode.weight >= 0.05;
    if (jumped) {
      for (const side of FEET) {
        if (state[side].kind === 'free') continue;
        close(side, t);
        state[side] = { kind: 'lock', since: t, pose: modelPose(root, side, input.halfWidth, mode) };
        lastModel[side] = null;
      }
    }
    const walking = mode.walk >= 0.5;
    const still = t - stillSince >= STILL_S;
    // Walking starts or stops: the model changes (the stride offset), so planted feet re-anchor where the model has
    // them now (footCorrection fades the correction out through the change, so this does not show).
    if (wasWalking !== null && walking !== wasWalking) {
      for (const side of FEET) {
        const s = state[side];
        if (s.kind !== 'lock') continue;
        close(side, t);
        state[side] = { kind: 'lock', since: t, pose: modelPose(root, side, input.halfWidth, mode) };
      }
    }
    wasWalking = on ? walking : null;
    // Feet whose step finished land; feet that leave the plan go free.
    for (const side of FEET) {
      const s = state[side];
      if (s.kind === 'step' && t >= s.until - 1e-9) {
        close(side, s.until);
        state[side] = { kind: 'lock', since: s.until, pose: s.to };
        lastStepEnd[side] = s.until;
      }
    }
    const wants: Array<{ side: FootSide; d: number; yaw: number }> = [];
    for (const side of FEET) {
      const s = state[side];
      const model = modelPose(root, side, input.halfWidth, mode);
      if (!on) {
        if (s.kind !== 'free') release(side, t);
        lastModel[side] = null;
        continue;
      }
      const prevModel = lastModel[side];
      lastModel[side] = mode.planted[side] ? model : null;
      if (s.kind === 'free') {
        if (mode.planted[side]) {
          close(side, t);
          state[side] = { kind: 'lock', since: t, pose: model };
        }
        continue;
      }
      if (s.kind !== 'lock') continue;
      const err = poseError(s.pose, model);
      if (walking) {
        if (!mode.planted[side] || err.d > WALK_RELEASE * input.scale) {
          lastModel[side] = prevModel;
          release(side, t);
        }
        continue;
      }
      if (!mode.planted[side]) {
        lastModel[side] = prevModel;
        release(side, t);
        continue;
      }
      const far = err.d > STEP_DIST * input.scale || err.yaw > STEP_YAW;
      const settle = still && (err.d > SETTLE_DIST * input.scale || err.yaw > SETTLE_YAW);
      if (far || settle) wants.push({ side, d: err.d / input.scale + err.yaw * 0.3, yaw: err.yaw });
    }
    if (wants.length > 0) {
      const other = (side: FootSide): FootSide => (side === 'l' ? 'r' : 'l');
      // The foot on the side of the turn leads (turning left: yaw grows), else the one further behind.
      const lead: FootSide = turning > 1e-4 ? 'l' : turning < -1e-4 ? 'r' : 'l';
      wants.sort((a, b) => (Math.abs(a.d - b.d) < 0.02 ? (a.side === lead ? -1 : 1) : b.d - a.d));
      for (const want of wants) {
        const o = state[other(want.side)];
        if (o.kind === 'step' || t - lastStepEnd[other(want.side)] < STEP_GAP_S) continue;
        const s = state[want.side];
        if (s.kind !== 'lock') continue;
        const until = t + STEP_S;
        const aim = Math.min(input.end, until + STEP_LEAD_S);
        const to = modelPose(input.path(aim), want.side, input.halfWidth, input.mode(aim));
        close(want.side, t);
        state[want.side] = { kind: 'step', since: t, until, from: s.pose, to };
        break;
      }
    }
  }
  for (const side of FEET) {
    const s = state[side];
    if (s.kind === 'step') {
      close(side, s.until);
      plan[side].push({ kind: 'lock', t0: s.until, t1: Math.max(s.until, input.end) + 1e6, pose: s.to });
    } else {
      close(side, input.end);
      // The last state holds for good past the planned range.
      const last = plan[side][plan[side].length - 1];
      if (last) last.t1 = Math.max(last.t1, input.end) + 1e6;
      else plan[side].push(s.kind === 'lock' ? { kind: 'lock', t0: input.start, t1: input.end + 1e6, pose: s.pose } : { kind: 'free', t0: input.start, t1: input.end + 1e6 });
    }
  }
  return plan;
}

/** The segment of a plan at t (binary search; before the first segment: the first). */
export function segmentAt(segments: readonly FootSegment[], t: number): { index: number; seg: FootSegment } | null {
  if (segments.length === 0) return null;
  let lo = 0;
  let hi = segments.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (segments[mid]!.t0 <= t) lo = mid;
    else hi = mid - 1;
  }
  return { index: lo, seg: segments[lo]! };
}

const smooth = (x: number): number => {
  const u = Math.min(1, Math.max(0, x));
  return u * u * (3 - 2 * u);
};

/** Where a foot of the plan is at t: its ground pose, the lift above the ground, the lock weight and step progress. */
export interface FootState {
  pose: FootPose;
  lift: number;
  weight: number;
  /** 0–1 progress through a step (0 when planted or free). */
  stepping: number;
}

export function footStateAt(plan: FootPlan, side: FootSide, t: number, scale: number): FootState | null {
  const found = segmentAt(plan[side], t);
  if (!found) return null;
  const { seg, index } = found;
  if (seg.kind === 'lock') return { pose: seg.pose, lift: 0, weight: 1, stepping: 0 };
  if (seg.kind === 'step') {
    const u = Math.min(1, Math.max(0, (t - seg.t0) / Math.max(1e-6, seg.t1 - seg.t0)));
    const e = smooth(u);
    const pose: FootPose = {
      x: seg.from.x + (seg.to.x - seg.from.x) * e,
      z: seg.from.z + (seg.to.z - seg.from.z) * e,
      yaw: seg.from.yaw + wrapAngle(seg.to.yaw - seg.from.yaw) * e,
    };
    return { pose, lift: STEP_LIFT * scale * Math.sin(Math.PI * u), weight: 1, stepping: u };
  }
  void index;
  return null;
}

/** A lock that just let go: its correction at release and the fading weight, or null. */
function releaseAt(plan: FootPlan, side: FootSide, t: number): { dx: number; dz: number; dyaw: number; weight: number } | null {
  const found = segmentAt(plan[side], t);
  const seg = found?.seg;
  if (seg?.kind !== 'free' || !seg.release || t - seg.t0 >= RELEASE_FADE_S || t < seg.t0) return null;
  return { ...seg.release, weight: 1 - smooth((t - seg.t0) / RELEASE_FADE_S) };
}

/** A correction limited to MAX_TWIST and MAX_DRAG × scale (the foot pivots and slides past that). */
function limited(dx: number, dz: number, dyaw: number, scale: number): { dx: number; dz: number; dyaw: number } {
  const d = Math.hypot(dx, dz);
  const k = d > MAX_DRAG * scale ? (MAX_DRAG * scale) / d : 1;
  return { dx: dx * k, dz: dz * k, dyaw: Math.min(MAX_TWIST, Math.max(-MAX_TWIST, dyaw)) };
}

/** The correction a foot gets at t: world offset from its model pose to the plan, the heading change and the lift. */
export interface FootCorrection {
  dx: number;
  dz: number;
  dyaw: number;
  lift: number;
  weight: number;
  stepping: number;
}

export function footCorrection(plan: FootPlan, input: Pick<FootPlanInput, 'path' | 'mode' | 'halfWidth' | 'scale'>, side: FootSide, t: number): FootCorrection | null {
  const mode = input.mode(t);
  if (mode.weight < 0.05) return null;
  const state = footStateAt(plan, side, t, input.scale);
  if (!state) {
    const r = releaseAt(plan, side, t);
    if (!r) return null;
    const c = limited(r.dx, r.dz, r.dyaw, input.scale);
    return { ...c, lift: 0, weight: r.weight * Math.min(1, mode.weight), stepping: 0 };
  }
  const model = modelPose(input.path(t), side, input.halfWidth, mode);
  // Through a walk ↔ stand crossfade the clip and the model trade places: the correction fades out at the midpoint,
  // where the plan re-anchors.
  const steady = Math.abs(2 * Math.min(1, Math.max(0, mode.walk)) - 1);
  const w = state.weight * Math.min(1, mode.weight) * steady;
  const c = limited(state.pose.x - model.x, state.pose.z - model.z, wrapAngle(state.pose.yaw - model.yaw), input.scale);
  return { ...c, lift: state.lift, weight: w, stepping: state.stepping };
}
