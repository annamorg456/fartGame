// Arm fit (SPEC §43.1, QR1): where the hands rest, in seat space. Sitting: on the armrests when present and in reach,
// else on the lap (thighs), the knees (knees up) or the seat beside the hips (legs straight); lying: by the sides, on
// the chest or behind the head (Auto by the support width); on a character: on the base below. Inside an enclosure,
// hands, elbows and knees are kept inside the walls. The viewport turns the targets into two-bone IK. Follow-up #44:
// targets are solved against the arm's reach (a relaxed elbow, never locked straight), a lying hand already by its
// side keeps its place, and lap hands rest on the thigh's morphed top (thighSurface.ts), a clip hand already on its
// thigh at its own place. Pure.
import type { FitArms, LegMode } from './layer.ts';
import type { Side } from './legs.ts';
import { closestOnCapsule, type Armrest, type SeatCapsule, type Vec3, type Walls } from './support.ts';
import { thighIsLevel, thighSurfaceAt, thighTop } from './thighSurface.ts';

export interface HandTarget {
  /** Wrist target (seat space). */
  wrist: Vec3;
  /** Where the elbow should point (seat space point). */
  pole: Vec3;
  /** Follow-up #44: 'thigh' = the clip's own hand resting on its thigh, lifted onto the thigh's surface. */
  kind?: 'thigh' | undefined;
}

export interface ArmJoints {
  shoulder: Vec3;
  elbow: Vec3;
  wrist: Vec3;
}

export interface SitArmInput {
  side: Side;
  arm: ArmJoints;
  /** Upper arm + forearm length (m). */
  reach: number;
  hip: Vec3;
  knee: Vec3;
  /** Thigh proxy radius (the hand rests on top of it). */
  thighRadius: number;
  seatY: number;
  armrest: Armrest | undefined;
  legs: LegMode;
  choice: FitArms;
  /** Body scale (standing height / 1.7). */
  scale: number;
  /** Seat depth in front of the hips (m), when measured: narrow seats have no room beside the hips. */
  seatDepth?: number | undefined;
  /** Another character sits on the lap: no lap or knee target (the rider's thighs are there). */
  lapTaken?: boolean | undefined;
}

/** Wrist height above the surface a relaxed hand rests on (palm thickness). */
export const HAND_REST = 0.035;
/** Follow-up #44: a seated hand rests at most this far from the shoulder (× arm length; the elbow about 57° bent). */
export const LAP_REACH = 0.88;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** Upper arm + forearm length of posed arm joints. */
export const armLength = (arm: ArmJoints): number => len(sub(arm.elbow, arm.shoulder)) + len(sub(arm.wrist, arm.elbow));

/** True when the wrist target is within the arm's reach (with a little slack so the elbow stays bent). */
export function inReach(shoulder: Vec3, target: Vec3, reach: number): boolean {
  return len(sub(target, shoulder)) <= reach * 0.97;
}

const elbowPole = (arm: ArmJoints, sign: number, scale: number): Vec3 => [arm.shoulder[0] + sign * 0.25 * scale, arm.shoulder[1] - 0.4 * scale, arm.shoulder[2] - 0.2 * scale];

/** The armrest wrist target, or null when there is none or it is out of reach. */
export function armrestTarget(input: SitArmInput): HandTarget | null {
  const rest = input.armrest;
  if (!rest) return null;
  const sign = input.side === 'l' ? 1 : -1;
  const wrist: Vec3 = [rest.top[0], rest.top[1] + HAND_REST * input.scale, Math.max(rest.top[2], input.hip[2] + 0.18 * input.scale)];
  if (!inReach(input.arm.shoulder, wrist, input.reach)) return null;
  return { wrist, pole: elbowPole(input.arm, sign, input.scale) };
}

/**
 * On the lap: on the top of the thigh (`at` of the way toward the knee; its morphed surface, thighSurface.ts), slightly
 * inward, slid back toward the hip until it is within LAP_REACH of the shoulder; null (keep the clip's arm) when even
 * the hip end is out of reach.
 */
function lapTarget(input: SitArmInput, at = 0.4): HandTarget | null {
  const sign = input.side === 'l' ? 1 : -1;
  const wristAt = (k: number): Vec3 => {
    const p = lerp(input.hip, input.knee, k);
    return [p[0] - sign * 0.02 * input.scale, p[1] + thighTop(k, input.thighRadius, input.scale) + HAND_REST * input.scale, p[2]];
  };
  const max = LAP_REACH * input.reach;
  const far = (k: number): boolean => len(sub(wristAt(k), input.arm.shoulder)) > max;
  let k = at;
  if (far(k)) {
    if (far(0)) return null;
    let lo = 0;
    let hi = at;
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) / 2;
      if (far(mid)) hi = mid;
      else lo = mid;
    }
    k = lo;
  }
  return { wrist: wristAt(k), pole: elbowPole(input.arm, sign, input.scale) };
}

/** On the knee top (knees up). */
function kneeTarget(input: SitArmInput): HandTarget {
  const sign = input.side === 'l' ? 1 : -1;
  const wrist: Vec3 = [input.knee[0], input.knee[1] + thighTop(0.93, input.thighRadius, input.scale) + HAND_REST * input.scale, input.knee[2] - 0.03 * input.scale];
  return { wrist, pole: elbowPole(input.arm, sign, input.scale) };
}

/** A clip hand this far from the thigh's surface (× scale) counts as resting on it… */
export const THIGH_REST_RANGE = 0.1;

/** How far past the wrist (× scale, along the forearm) the palm's centre lies: where a resting hand bears on the thigh. */
const PALM_AHEAD = 0.045;

/**
 * Follow-up #44: the clip's own hand where it rests on a level thigh (over it between the hip crease and the knee,
 * within THIGH_REST_RANGE of its top): the same place, only ever lifted, until the wrist is HAND_REST over the thigh's
 * morphed surface (a heavier or more muscular body's thigh rises past a clip authored on the base body). The surface
 * is read at the wrist and under the palm's centre, the higher (a lap wrist sits on the thigh's outer edge, where the
 * estimate drops toward the hip–knee line: lowering a hand to it there sank lap hands 4–6 cm into the thigh). A hand
 * already over it keeps the clip's place exactly. Null when the hand is elsewhere.
 */
export function thighRestTarget(side: Side, arm: ArmJoints, hip: Vec3, knee: Vec3, thighRadius: number, scale: number): HandTarget | null {
  if (!thighIsLevel(hip, knee)) return null;
  const surface = thighSurfaceAt(hip, knee, thighRadius, scale, arm.wrist[0], arm.wrist[2]);
  if (!surface || surface.k < 0.1 || surface.k > 1.02) return null;
  const forearm = sub(arm.wrist, arm.elbow);
  const fl = len(forearm);
  const palm = fl > 1e-6 ? thighSurfaceAt(hip, knee, thighRadius, scale, arm.wrist[0] + (forearm[0] / fl) * PALM_AHEAD * scale, arm.wrist[2] + (forearm[2] / fl) * PALM_AHEAD * scale) : null;
  const y = Math.max(surface.y, palm?.y ?? -Infinity) + HAND_REST * scale;
  if (Math.abs(arm.wrist[1] - y) > THIGH_REST_RANGE * scale) return null;
  return { wrist: [arm.wrist[0], Math.max(arm.wrist[1], y), arm.wrist[2]], pole: elbowPole(arm, side === 'l' ? 1 : -1, scale), kind: 'thigh' };
}

/** A lap target, or the clip hand's own place on the thigh when it rests there and is in reach. */
function onLap(input: SitArmInput, at: number): HandTarget | null {
  const own = thighRestTarget(input.side, input.arm, input.hip, input.knee, input.thighRadius, input.scale);
  if (own && len(sub(own.wrist, input.arm.shoulder)) <= LAP_REACH * input.reach) return own;
  return lapTarget(input, at);
}

/** On the seat beside the hips. */
function besideTarget(input: SitArmInput): HandTarget {
  const sign = input.side === 'l' ? 1 : -1;
  const wrist: Vec3 = [input.hip[0] + sign * 0.12 * input.scale, input.seatY + HAND_REST * input.scale, input.hip[2] + 0.04 * input.scale];
  return { wrist, pole: [input.arm.shoulder[0] + sign * 0.3 * input.scale, input.arm.shoulder[1], input.arm.shoulder[2] - 0.3 * input.scale] };
}

/** Where a seated hand rests (null = leave the clip's arm alone). */
export function sitHandTarget(input: SitArmInput): HandTarget | null {
  const choice = input.choice;
  if (choice === 'off') return null;
  if (choice === 'auto' || choice === 'rests') {
    const rest = armrestTarget(input);
    if (rest) return rest;
  }
  if (choice === 'sides') return besideTarget(input);
  if (choice === 'chest' || choice === 'behind-head') return null; // lying choices: sitting keeps the clip's arms
  // A rider on the lap: beside the hips where the seat has room, else the clip's arms.
  if (input.lapTaken) return (input.seatDepth ?? Infinity) >= 0.25 * input.scale ? besideTarget(input) : null;
  if (input.legs === 'knees-up') return kneeTarget(input);
  // Follow-up #44: beside the hips only where the seat has room for the hands (a shoebox or a lid has none).
  if (input.legs === 'legs-straight') return (input.seatDepth ?? Infinity) >= 0.25 * input.scale ? besideTarget(input) : onLap(input, 0.3);
  return onLap(input, input.legs === 'dangling' ? 0.3 : 0.4);
}

// ── Lying ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export type LyingArms = 'sides' | 'chest' | 'behind-head';

/** Auto arms for lying: on the chest when the support is narrow (sofa), by the sides when wide (bed). */
export function lyingArmsFor(choice: FitArms, supportWidth: number, shoulderWidth: number): LyingArms | null {
  if (choice === 'off' || choice === 'rests') return null;
  if (choice === 'sides' || choice === 'chest' || choice === 'behind-head') return choice;
  if (choice === 'lap') return 'chest';
  return supportWidth < shoulderWidth + 0.25 ? 'chest' : 'sides';
}

export interface LyingArmInput {
  side: Side;
  arm: ArmJoints;
  pelvis: Vec3;
  chest: Vec3;
  head: Vec3;
  /** Body frame (seat space unit vectors): toward the head, the character's left, and up off the surface. */
  axis: Vec3;
  left: Vec3;
  up: Vec3;
  /** Surface height along `up` (seat space y of the surface). */
  surfaceY: number;
  scale: number;
  /** Top of the belly along `up` (hands on the chest rest on it); default 0.14 × s over the pelvis–chest line. */
  bellyTop?: number | undefined;
  /** Half the support's width around the body axis (narrow couches and boxes keep the hands and elbows in). */
  halfWidth?: number | undefined;
}

/** Follow-up #44: a lying wrist rests this high over the surface (about the hand's thickness, × scale). */
export const LYING_WRIST = 0.045;
/** A relaxed lying arm reaches this far (× arm length): the elbow about 16–23° bent, sagging toward the surface. */
export const LYING_REACH = 0.98;
/**
 * 'sides': a clip hand closer than the first distance to its rest (× scale) keeps its place and only settles onto the
 * surface; past the second it goes to the rest.
 */
export const SIDES_NEAR: readonly [number, number] = [0.06, 0.1];

const along = (p: Vec3, axis: Vec3, d: number): Vec3 => [p[0] + axis[0] * d, p[1] + axis[1] * d, p[2] + axis[2] * d];

/** Wrist target for a lying arm arrangement. */
export function lyingHandTarget(arrangement: LyingArms, input: LyingArmInput): HandTarget {
  const sign = input.side === 'l' ? 1 : -1;
  const s = input.scale;
  const out = (p: Vec3, d: number): Vec3 => along(p, input.left, sign * d);
  const lift = (p: Vec3, d: number): Vec3 => along(p, input.up, d);
  /** p moved along `up` to height h. */
  const at = (p: Vec3, h: number): Vec3 => lift(p, h - dot(p, input.up));
  const shoulder = input.arm.shoulder;
  const shoulderOut = sign * dot(sub(shoulder, input.pelvis), input.left);
  /** Lateral distance from the body axis, kept a hand's width inside the support. */
  const lateral = (d: number): number => (input.halfWidth === undefined ? d : Math.max(0, Math.min(d, input.halfWidth - 0.05 * s)));
  /** p moved across onto the body axis (the pelvis line). */
  const onAxis = (p: Vec3): Vec3 => out(p, -sign * dot(sub(p, input.pelvis), input.left));
  if (arrangement === 'sides') {
    // The hand by the hip at a relaxed arm's length, the elbow sagging toward the surface.
    const rest = input.surfaceY + LYING_WRIST * s;
    const wide = lateral(shoulderOut + 0.06 * s) - shoulderOut;
    const drop = dot(shoulder, input.up) - rest;
    const reach = LYING_REACH * armLength(input.arm);
    const back = Math.sqrt(Math.max(0, reach * reach - wide * wide - drop * drop));
    const toward = dot(sub(shoulder, input.pelvis), input.axis) - back;
    const reached = at(out(along(onAxis(input.pelvis), input.axis, toward), shoulderOut + wide), rest);
    // A clip hand already by the side keeps its place and only settles onto the surface.
    const near = smoothstep(SIDES_NEAR[0] * s, SIDES_NEAR[1] * s, len(sub(input.arm.wrist, reached)));
    return { wrist: lerp(at(input.arm.wrist, rest), reached, near), pole: out(lift(shoulder, -0.25 * s), 0.12 * s) };
  }
  if (arrangement === 'chest') {
    // The hands on the belly, the elbows dropped beside the torso.
    const mid = lerp(input.pelvis, input.chest, 0.45);
    const top = input.bellyTop ?? dot(mid, input.up) + 0.14 * s;
    const wrist = at(out(onAxis(mid), lateral(0.07 * s)), top + HAND_REST * s);
    const elbowOut = lateral(shoulderOut + 0.3 * s) - shoulderOut;
    return { wrist, pole: out(at(shoulder, Math.max(dot(shoulder, input.up) - 0.1 * s, input.surfaceY + 0.05 * s)), elbowOut) };
  }
  const behind = out(along(input.head, input.axis, 0.04 * s), 0.07 * s);
  const wrist: Vec3 = [behind[0], input.surfaceY + HAND_REST * s, behind[2]];
  return { wrist, pole: out(along(shoulder, input.axis, 0.3 * s), 0.25 * s) };
}

/**
 * Follow-up #44: how much of a lying hand Auto arms take, from where the clip has it (seat space, y = up off the
 * surface): a hand resting low by or on the body, toward the feet from the neck, is taken; a raised or gesturing hand
 * (at the face, behind the head, in the air) is left to the clip.
 */
export function lyingRestingWeight(wrist: Vec3, pelvis: Vec3, neck: Vec3, s: number): number {
  const ax = neck[0] - pelvis[0];
  const az = neck[2] - pelvis[2];
  const l = Math.hypot(ax, az);
  if (l < 1e-6) return 0;
  const rx = wrist[0] - pelvis[0];
  const rz = wrist[2] - pelvis[2];
  const toward = 1 - smoothstep(l - 0.15 * s, l - 0.02 * s, (rx * ax + rz * az) / l);
  const low = 1 - smoothstep(0.18 * s, 0.3 * s, wrist[1] - pelvis[1]);
  const near = 1 - smoothstep(0.45 * s, 0.6 * s, Math.abs(rx * az - rz * ax) / l);
  return toward * low * near;
}

// ── On characters and inside boxes ────────────────────────────────────────────────────────────────────────────────

/** Riding a character: the hand rests on the base's surface in front of the hips. */
export function rideHandTarget(side: Side, arm: ArmJoints, hip: Vec3, capsules: readonly SeatCapsule[], reach: number, scale: number): HandTarget | null {
  const sign = side === 'l' ? 1 : -1;
  const want: Vec3 = [hip[0] + sign * 0.06 * scale, hip[1] - 0.02 * scale, hip[2] + 0.16 * scale];
  let best: { point: Vec3; normal: Vec3; distance: number } | null = null;
  for (const c of capsules) {
    const hit = closestOnCapsule(c, want);
    if (!best || hit.distance < best.distance) best = hit;
  }
  if (!best || best.distance > 0.3 * scale) return null;
  const wrist: Vec3 = [
    best.point[0] + best.normal[0] * HAND_REST * scale, best.point[1] + best.normal[1] * HAND_REST * scale,
    best.point[2] + best.normal[2] * HAND_REST * scale,
  ];
  if (!inReach(arm.shoulder, wrist, reach)) return null;
  return { wrist, pole: elbowPole(arm, sign, scale) };
}

/** A point clamped inside the walls (seat space; walls are distances from the origin), `radius` from each wall. */
export function keepInside(p: Vec3, walls: Walls, radius: number): Vec3 {
  const clamp = (v: number, lo: number, hi: number): number => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));
  return [clamp(p[0], -walls.right + radius, walls.left - radius), p[1], clamp(p[2], -walls.back + radius, walls.front - radius)];
}

/** How far a point is outside the walls (0 inside). */
export function outsideBy(p: Vec3, walls: Walls, radius: number): number {
  const q = keepInside(p, walls, radius);
  return Math.hypot(p[0] - q[0], p[2] - q[2]);
}
