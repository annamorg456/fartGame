// QR4 (SPEC §43.4): the gaze model, a pure function of (seed, scene time, state). Angles are degrees in the head's
// frame: yaw > 0 toward the character's left, pitch > 0 down.
//   - Saccades: fixations in 0.33 s slots, each jumping (35 ms) at a seeded moment of its slot, so 2–4 small jumps a
//     second at rest; smaller while staring at a target.
//   - Glances: now and then the gaze shifts 8–25° to a side and back; the eyes jump first and the head follows
//     EYE_LEAD_S later with 45 % of the shift (the eyes counter-rotate as it arrives: eyes lead head turns). A shift
//     over 15° blinks.
//   - Aversion: while thinking the eyes go up and to a side, while embarrassed down and to a side (sides switch).
//   - Convergence: each eye aims at a near target on its own (`vergenceDeg` for the symmetric case).
//   - Attention spans (someone else talking) ramp in with the eyes first and the head EYE_LEAD_S later.
import { hash3, lerp, ramp, smoothstep } from './noise.ts';

export const EYE_LEAD_S = 0.1;
export const SACCADE_SLOT_S = 1 / 3;
export const SACCADE_MOVE_S = 0.035;
/** Eye rotation limits relative to the head (degrees): yaw ±, pitch up (negative) and down. */
export const EYE_YAW_LIMIT = 32;
export const EYE_PITCH_UP = 22;
export const EYE_PITCH_DOWN = 28;
/** A gaze shift wider than this blinks (degrees). */
export const TURN_BLINK_DEG = 15;
const GLANCE_JUMP_S = 0.05;
const HEAD_RISE_S = 0.35;
const HEAD_SHARE = 0.45;

export interface YawPitchDeg {
  yaw: number;
  pitch: number;
}

export interface GazeState {
  /** 0 calm … 1 fidgety. */
  liveliness: number;
  /** A look target holds the gaze (fewer, smaller glances and saccades). */
  staring: boolean;
  talking: boolean;
  /** Thinking (0–1): eyes up and aside. */
  thinking: number;
  /** Embarrassed (0–1): eyes down and aside. */
  embarrassed: number;
  /** An attention target (a speaker) holds the gaze (0–1): no glances. */
  attending?: number;
}

export interface GazeFrame {
  /** Eye offset from the attention direction, in the head frame. */
  eyes: YawPitchDeg;
  /** The head's share of glances and aversion (added on the neck and head). */
  head: YawPitchDeg;
  /** Eyelid closure from blinks on big gaze shifts (0–1). */
  blink: number;
}

export function clampEyes(a: YawPitchDeg): YawPitchDeg {
  return {
    yaw: Math.min(EYE_YAW_LIMIT, Math.max(-EYE_YAW_LIMIT, a.yaw)),
    pitch: Math.min(EYE_PITCH_DOWN, Math.max(-EYE_PITCH_UP, a.pitch)),
  };
}

/** Jump time of saccade slot k (seconds). */
export function saccadeTime(seed: number, k: number): number {
  return (k + 0.15 + 0.7 * hash3(seed, 70, k)) * SACCADE_SLOT_S;
}

function fixation(seed: number, k: number, amp: number): YawPitchDeg {
  return { yaw: (hash3(seed, 71, k) * 2 - 1) * amp, pitch: (hash3(seed, 72, k) * 2 - 1) * amp * 0.6 };
}

/** Saccade offset at t (degrees, amplitude `amp`: about 1.8° at rest). */
export function saccadeAt(seed: number, t: number, amp: number): YawPitchDeg {
  const k = Math.floor(t / SACCADE_SLOT_S);
  const jump = saccadeTime(seed, k);
  const before = fixation(seed, k - 1, amp);
  if (t < jump) return before;
  const after = fixation(seed, k, amp);
  const u = smoothstep((t - jump) / SACCADE_MOVE_S);
  return { yaw: lerp(before.yaw, after.yaw, u), pitch: lerp(before.pitch, after.pitch, u) };
}

/** Typical blink closure curve: fast close, short hold, slower open (duration ~0.14 s). */
export function quickBlink(dt: number): number {
  if (dt < 0 || dt >= 0.14) return 0;
  if (dt < 0.045) return dt / 0.045;
  if (dt < 0.07) return 1;
  const u = (dt - 0.07) / 0.07;
  return 1 - u * u * (3 - 2 * u);
}

export interface Glance {
  start: number;
  hold: number;
  yaw: number;
  pitch: number;
}

/** Glance window length (seconds) at a Liveliness. */
export const glanceWindow = (liveliness: number): number => lerp(10, 4.5, Math.min(1, Math.max(0, liveliness)));

/** The glances that can touch t (the previous and the current window). */
export function glancesNear(seed: number, t: number, state: GazeState): Glance[] {
  const length = glanceWindow(state.liveliness);
  const attending = state.attending ?? 0;
  const prob = (state.staring ? 0.15 : state.talking ? 0.7 : 0.55) * (1 - attending);
  const out: Glance[] = [];
  const w = Math.floor(t / length);
  for (const k of [w - 1, w]) {
    if (hash3(seed, 80, k) >= prob) continue;
    const side = hash3(seed, 81, k) < 0.5 ? -1 : 1;
    const size = state.staring ? 0.5 : 1;
    out.push({
      start: (k + 0.1 + 0.4 * hash3(seed, 82, k)) * length,
      hold: 0.6 + 0.9 * hash3(seed, 83, k),
      yaw: side * (8 + 17 * hash3(seed, 84, k)) * size,
      pitch: (-4 + 10 * hash3(seed, 85, k)) * size,
    });
  }
  return out;
}

/** Eye envelope (0–1) and head envelope of a glance at t. */
function glanceEnvelope(g: Glance, t: number): { eye: number; head: number } {
  const end = g.start + g.hold;
  const eye = ramp(g.start, g.start + GLANCE_JUMP_S, t) * (1 - ramp(end, end + GLANCE_JUMP_S, t));
  const h0 = g.start + EYE_LEAD_S;
  const h1 = end + EYE_LEAD_S;
  const head = ramp(h0, h0 + HEAD_RISE_S, t) * (1 - ramp(h1, h1 + HEAD_RISE_S, t));
  return { eye, head };
}

/** Aversion offset (eyes) at t for thinking / embarrassed weights; sides switch every 2.5–4 s. */
export function aversionAt(seed: number, t: number, thinking: number, embarrassed: number): YawPitchDeg {
  const w = thinking + embarrassed;
  if (w <= 1e-4) return { yaw: 0, pitch: 0 };
  const slot = 3.2;
  const k = Math.floor(t / slot);
  const sideOf = (i: number): number => (hash3(seed, 90, i) < 0.5 ? -1 : 1);
  const switchAt = (k + 0.2 * hash3(seed, 91, k)) * slot;
  const side = t < switchAt ? sideOf(k - 1) : lerp(sideOf(k - 1), sideOf(k), smoothstep((t - switchAt) / 0.06));
  return {
    yaw: side * (14 * thinking + 10 * embarrassed),
    pitch: -10 * thinking + 16 * embarrassed,
  };
}

/** The gaze offsets at t. */
export function gazeAt(seed: number, t: number, state: GazeState): GazeFrame {
  const amp = state.staring ? 0.7 : state.talking ? 2.2 : 1.8;
  const s = saccadeAt(seed, t, amp);
  let eyeYaw = s.yaw;
  let eyePitch = s.pitch;
  let headYaw = 0;
  let headPitch = 0;
  let blink = 0;
  for (const g of glancesNear(seed, t, state)) {
    const env = glanceEnvelope(g, t);
    const hy = g.yaw * HEAD_SHARE * env.head;
    const hp = g.pitch * HEAD_SHARE * env.head;
    eyeYaw += g.yaw * env.eye - hy;
    eyePitch += g.pitch * env.eye - hp;
    headYaw += hy;
    headPitch += hp;
    if (Math.hypot(g.yaw, g.pitch) > TURN_BLINK_DEG) {
      blink = Math.max(blink, quickBlink(t - g.start + 0.01), quickBlink(t - g.start - g.hold + 0.01) * 0.9);
    }
  }
  const avert = aversionAt(seed, t, Math.min(1, state.thinking), Math.min(1, state.embarrassed));
  eyeYaw += avert.yaw * 0.75;
  eyePitch += avert.pitch * 0.75;
  headYaw += avert.yaw * 0.25;
  headPitch += avert.pitch * 0.25;
  return { eyes: { yaw: eyeYaw, pitch: eyePitch }, head: { yaw: headYaw, pitch: headPitch }, blink };
}

/** Weight (0–1) of an attention span [start, end] at t, delayed by `delay` (eyes 0, head EYE_LEAD_S). */
export function attentionRamp(start: number, end: number, t: number, delay: number, rise = 0.3): number {
  return ramp(start + delay, start + delay + rise, t) * (1 - ramp(end + delay, end + delay + rise, t));
}

/** Inward rotation of each eye (degrees) to converge on a point `distance` m ahead (interpupillary `ipd` m). */
export function vergenceDeg(distance: number, ipd = 0.062): number {
  if (!(distance > 1e-3)) return 0;
  return (Math.atan(ipd / 2 / distance) * 180) / Math.PI;
}
