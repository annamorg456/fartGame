// Camera move presets (SPEC §25.4, C2): one click writes the keys of a classic move over a time range, starting from
// the camera as it is at the range start. Pure: `planMove` turns the form values and the camera's start state into
// keys (and constraint changes); the command (document/commands/cameraMoves.ts) writes them. Long turns are split so
// no step turns more than 60° (30° for orbits), with key times that keep one smooth speed curve (interpolate.ts).
import { Quaternion, Vector3 } from 'three';
import type { Easing, Keyframe, KeyTransform } from '../animation/timeline/model.ts';
import type { Id, Vec3 } from '../document/types.ts';
import { lookAtQuaternion } from './constraints.ts';
import { type DollyZoomConstraint, dollyZoomDepthRange, dollyZoomFocal } from './dollyZoom.ts';
import { degOfQuat, forwardOf, quatOfDeg, type SegmentKey, segmentKeys, segmentsForAngle } from './interpolate.ts';
import { type CameraImpact, clampFocal, IMPACT_DEFAULTS } from './model.ts';

export type CameraMoveKind =
  | 'pan' | 'tilt' | 'roll' | 'dolly' | 'truck' | 'pedestal' | 'zoom' | 'dollyZoom' | 'orbit' | 'pushIn' | 'pullOut'
  | 'crashZoom' | 'whipPan';

export interface MoveSpec {
  label: string;
  hint: string;
  /** Default and allowed duration (s). */
  duration: number;
  durationRange: readonly [number, number];
  intensity: number;
  intensityRange: readonly [number, number];
  intensityLabel: string;
  unit: '°' | 'm' | '×';
  /** Labels of direction 1 and -1; null when the move has one direction. */
  directions: readonly [string, string] | null;
  easing: Easing;
  target: 'none' | 'optional' | 'required';
}

const angle = (label: string, hint: string, duration: number, intensity: number, max: number, directions: readonly [string, string]): MoveSpec => ({
  label, hint, duration, durationRange: [0.1, 30], intensity, intensityRange: [1, max], intensityLabel: 'Angle', unit: '°', directions,
  easing: 'smooth', target: 'none',
});
const distance = (label: string, hint: string, intensity: number, directions: readonly [string, string] | null, easing: Easing = 'smooth'): MoveSpec => ({
  label, hint, duration: 3, durationRange: [0.1, 30], intensity, intensityRange: [0.05, 20], intensityLabel: 'Distance', unit: 'm',
  directions, easing, target: 'none',
});

export const MOVES: Readonly<Record<CameraMoveKind, MoveSpec>> = {
  pan: angle('Pan', 'Turns left or right on a tripod', 2, 30, 360, ['Left', 'Right']),
  tilt: angle('Tilt', 'Tips the view up or down', 2, 15, 170, ['Up', 'Down']),
  roll: angle('Roll', 'Rotates the frame about the view axis', 2, 15, 180, ['Left', 'Right']),
  dolly: distance('Dolly', 'Moves forward or back along the view', 1, ['In', 'Out']),
  truck: distance('Truck', 'Slides sideways', 1, ['Left', 'Right']),
  pedestal: { ...distance('Pedestal', 'Rises or sinks straight up and down', 0.5, ['Up', 'Down']), duration: 2 },
  zoom: {
    label: 'Zoom', hint: 'Changes the focal length (log space, so it feels even)', duration: 2, durationRange: [0.1, 30],
    intensity: 2, intensityRange: [1.05, 10], intensityLabel: 'Zoom', unit: '×', directions: ['In', 'Out'], easing: 'smooth', target: 'none',
  },
  dollyZoom: {
    ...distance('Dolly zoom', 'Vertigo: moves while the lens keeps the subject the same size', 1.5, ['Push in', 'Pull out']),
    target: 'required',
  },
  orbit: {
    label: 'Orbit', hint: 'Circles around the target while looking at it', duration: 6, durationRange: [0.2, 60], intensity: 180,
    intensityRange: [5, 720], intensityLabel: 'Angle', unit: '°', directions: ['Left', 'Right'], easing: 'smooth', target: 'required',
  },
  pushIn: { ...distance('Push in', 'Slow dolly in with a slight zoom', 0.6, null, 'easeInOut'), duration: 4 },
  pullOut: { ...distance('Pull out / reveal', 'Slow dolly out with a slight zoom out', 0.8, null, 'easeInOut'), duration: 4 },
  crashZoom: {
    label: 'Crash zoom', hint: 'A punchy zoom in about 0.2 s (onto the target when picked), with an impact shake',
    duration: 0.2, durationRange: [0.1, 0.6], intensity: 3, intensityRange: [1.5, 10], intensityLabel: 'Zoom', unit: '×',
    directions: null, easing: 'easeIn', target: 'optional',
  },
  whipPan: { ...angle('Whip pan', 'A very fast pan (blurs in the render)', 0.15, 90, 270, ['Left', 'Right']), durationRange: [0.05, 0.6] },
};

export const MOVE_KINDS = Object.keys(MOVES) as CameraMoveKind[];

/** The camera at the start of the range. */
export interface MoveCamera {
  position: Vec3;
  /** The document rotation (kept by position-only moves, so a look-at keeps aiming). */
  rotationDeg: Vec3;
  /** Where the camera actually points without roll (look-at resolved), the base of turning moves. */
  aimDeg: Vec3;
  focalLengthMm: number;
  rollDeg: number;
}

export interface MoveInput {
  kind: CameraMoveKind;
  start: number;
  duration: number;
  intensity: number;
  /** 1 = the first direction label, -1 = the second. */
  direction: 1 | -1;
  easing: Easing;
  /** 0–1 ease amount of the move's keys. */
  ease: number;
  camera: MoveCamera;
  target?: { targetId: Id; bone?: string; point: Vec3 };
  /** Crash zoom: the impact burst to add at the end (null = none). */
  impact?: { id: Id; seed: number } | null;
}

export interface MovePlan {
  start: number;
  end: number;
  transformKeys?: Keyframe<KeyTransform>[];
  focalKeys?: Keyframe<number>[];
  rollKeys?: Keyframe<number>[];
  /** null removes the look-at (turning moves bake the aim into rotation keys); absent keeps it. */
  lookAt?: { targetId: Id; bone?: string } | null;
  dollyZoom?: DollyZoomConstraint;
  impact?: CameraImpact;
  /** Something the user should know (a clamped distance). */
  note?: string;
}

export type MoveResult = MovePlan | { error: string };

const DEG = Math.PI / 180;
const UP = new Vector3(0, 1, 0);
const r4 = (v: number): number => {
  const x = Math.round(v * 1e4) / 1e4;
  return Object.is(x, -0) ? 0 : x;
};
const vec = (v: Vector3): Vec3 => [r4(v.x), r4(v.y), r4(v.z)];
const transform = (position: Vec3, rotationDeg: Vec3): KeyTransform => ({ position, rotationDeg: [...rotationDeg], scale: [1, 1, 1] });

function toKey<T>(sk: SegmentKey, value: T): Keyframe<T> {
  return sk.ease !== undefined ? { t: sk.t, value, easing: sk.easing, ease: sk.ease } : { t: sk.t, value, easing: sk.easing };
}

/** Keys of a move split into `segments` equal steps: value(f) for f = 0, 1/n, …, 1. */
function chain<T>(input: MoveInput, segments: number, value: (f: number) => T): Keyframe<T>[] {
  return segmentKeys(segments, input.start, input.duration, input.easing, input.ease).map((sk, i) => toKey(sk, value(i / segments)));
}

const clamp = (v: number, [a, b]: readonly [number, number]): number => (Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : a);

/** Plans a move. Invalid input (missing target, subject behind the camera) returns an error message. */
export function planMove(input: MoveInput): MoveResult {
  const spec = MOVES[input.kind];
  const duration = clamp(input.duration, spec.durationRange);
  const intensity = clamp(input.intensity, spec.intensityRange);
  const it: MoveInput = { ...input, duration, intensity };
  const base = { start: it.start, end: it.start + duration };
  const { camera } = it;
  const sign = it.direction;
  const p0 = new Vector3(...camera.position);
  const aim = quatOfDeg(camera.aimDeg);
  const forward = new Vector3(...forwardOf(aim));
  if (spec.target === 'required' && !it.target) return { error: `${spec.label} needs a target` };

  switch (it.kind) {
    case 'pan':
    case 'whipPan': {
      const turn = new Quaternion();
      const keys = chain(it, segmentsForAngle(intensity), (f) =>
        transform(camera.position, degOfQuat(turn.setFromAxisAngle(UP, sign * intensity * f * DEG).multiply(aim))));
      return { ...base, transformKeys: keys, lookAt: null };
    }
    case 'tilt': {
      const turn = new Quaternion();
      const axis = new Vector3(1, 0, 0);
      const keys = chain(it, segmentsForAngle(intensity), (f) =>
        transform(camera.position, degOfQuat(aim.clone().multiply(turn.setFromAxisAngle(axis, sign * intensity * f * DEG)))));
      return { ...base, transformKeys: keys, lookAt: null };
    }
    case 'roll':
      return { ...base, rollKeys: chain(it, 1, (f) => r4(clamp(camera.rollDeg + sign * intensity * f, [-180, 180]))) };
    case 'dolly':
    case 'truck':
    case 'pedestal': {
      const dir = it.kind === 'dolly' ? forward
        : it.kind === 'truck' ? new Vector3(-1, 0, 0).applyQuaternion(aim)
          : UP.clone();
      const keys = chain(it, 1, (f) => transform(vec(p0.clone().addScaledVector(dir, sign * intensity * f)), camera.rotationDeg));
      return { ...base, transformKeys: keys };
    }
    case 'zoom': {
      const f1 = clampFocal(camera.focalLengthMm * intensity ** sign);
      return { ...base, focalKeys: chain(it, 1, (f) => (f === 0 ? camera.focalLengthMm : r4(f1))) };
    }
    case 'pushIn':
    case 'pullOut': {
      const s = it.kind === 'pushIn' ? 1 : -1;
      const f1 = clampFocal(camera.focalLengthMm * 1.12 ** s);
      return {
        ...base,
        transformKeys: chain(it, 1, (f) => transform(vec(p0.clone().addScaledVector(forward, s * intensity * f)), camera.rotationDeg)),
        focalKeys: chain(it, 1, (f) => (f === 0 ? camera.focalLengthMm : r4(f1))),
      };
    }
    case 'crashZoom': {
      const f1 = clampFocal(camera.focalLengthMm * intensity);
      const plan: MovePlan = { ...base, focalKeys: chain(it, 1, (f) => (f === 0 ? camera.focalLengthMm : r4(f1))) };
      if (it.target) {
        const end = lookAtQuaternion(p0, new Vector3(...it.target.point), 0);
        plan.transformKeys = chain(it, 1, (f) => transform(camera.position, f === 0 ? camera.aimDeg : degOfQuat(end)));
        plan.lookAt = null;
      }
      if (it.impact) {
        plan.impact = { id: it.impact.id, t: base.end, amplitude: IMPACT_DEFAULTS.amplitude * 0.8, frequency: IMPACT_DEFAULTS.frequency, seed: it.impact.seed };
      }
      return plan;
    }
    case 'dollyZoom':
      return planDollyZoom(it, base, p0, forward);
    case 'orbit':
      return planOrbit(it, base, p0);
  }
}

function planDollyZoom(it: MoveInput, base: { start: number; end: number }, p0: Vector3, forward: Vector3): MoveResult {
  const target = it.target!;
  const depth0 = new Vector3(...target.point).sub(p0).dot(forward);
  if (depth0 < 0.2) return { error: 'The target must be in front of the camera' };
  const [minDepth, maxDepth] = dollyZoomDepthRange(it.camera.focalLengthMm, depth0);
  const wanted = depth0 - it.direction * it.intensity;
  const depth1 = Math.min(maxDepth, Math.max(minDepth, wanted));
  const travel = depth0 - depth1;
  const f1 = dollyZoomFocal(it.camera.focalLengthMm, depth0, depth1);
  const plan: MovePlan = {
    ...base,
    transformKeys: chain(it, 1, (f) => transform(vec(p0.clone().addScaledVector(forward, travel * f)), it.camera.rotationDeg)),
    focalKeys: chain(it, 1, (f) => (f === 0 ? it.camera.focalLengthMm : r4(f1))),
    dollyZoom: {
      targetId: target.targetId, ...(target.bone ? { bone: target.bone } : {}),
      start: base.start, end: base.end, refFocalMm: it.camera.focalLengthMm, refDepth: r4(depth0),
    },
  };
  if (Math.abs(wanted - depth1) > 1e-6) plan.note = `Distance limited to ${Math.abs(travel).toFixed(2)} m by the focal range`;
  return plan;
}

function planOrbit(it: MoveInput, base: { start: number; end: number }, p0: Vector3): MoveResult {
  const target = it.target!;
  const center = new Vector3(...target.point);
  const offset = p0.clone().sub(center);
  if (Math.hypot(offset.x, offset.z) < 0.05) return { error: 'The camera is right above the target: move it to the side first' };
  // Moving to the camera's right is a positive turn about +Y when it faces the target.
  const total = -it.direction * it.intensity;
  const turn = new Quaternion();
  const keys = chain(it, segmentsForAngle(total, 30), (f) => {
    const p = offset.clone().applyQuaternion(turn.setFromAxisAngle(UP, total * f * DEG)).add(center);
    return transform(vec(p), degOfQuat(lookAtQuaternion(p, center, 0)));
  });
  return { ...base, transformKeys: keys, lookAt: { targetId: target.targetId, ...(target.bone ? { bone: target.bone } : {}) } };
}
