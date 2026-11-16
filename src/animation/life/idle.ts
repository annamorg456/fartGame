// QR4 (SPEC §43.4): the idle life layer, an additive pose offset that is a pure function of (seed, scene time,
// Liveliness, posture): micro head motion (all postures); standing weight shifts (the pelvis drops on the free leg,
// whose knee relaxes, the spine counters: the "shift feet" of the pool); seated sway and an occasional re-sit (lift,
// slide back, settle); lying sway and an occasional shift; shoulder settles (a little shrug that drops and settles);
// finger fidgets (taps of one finger, a thumb rub, a soft curl). Events live in seeded windows (at most one per window
// and channel), so nothing integrates over time. Rotations are degrees around the rest-global axes carried by each
// bone (x bends forward, y turns to the character's left, z rolls its +X up), as the authored poses use. Pure.
import { hash3, lerp, noise2, ramp, smoothstep } from './noise.ts';

export type LifePosture = 'stand' | 'sit' | 'lie';
export type Deg3 = [number, number, number];

export interface IdleInput {
  seed: number;
  t: number;
  /** 0 calm … 1 fidgety. */
  liveliness: number;
  posture: LifePosture | null;
  /** Overall weight (the duck under keyed blocks and reactions, 0–1). */
  weight: number;
  /** Share of a walk in the base (0–1): weight shifts and finger fidgets fade out. */
  walking?: number;
  /** Lying on the side (not the back or front): the lying shift rolls over the shoulder and hip, without a rise. */
  onSide?: boolean;
}

export interface IdleFrame {
  bones: Array<[string, Deg3]>;
  /** Pelvis displacement in character space (metres; x left, y up, z forward). */
  pelvis: Deg3;
  /** Extra finger flexion (degrees) per hand: thumb, index, middle, ring, pinky. */
  fingers: { l: number[]; r: number[] };
}

export const EMPTY_IDLE: IdleFrame = { bones: [], pelvis: [0, 0, 0], fingers: { l: [0, 0, 0, 0, 0], r: [0, 0, 0, 0, 0] } };

/** Pelvis rise (m) at a full lying shift: the body rolls about the edge it rolls onto, not through the floor. */
export const LYING_SHIFT_LIFT = 0.012;

/** Amplitude factor of the Liveliness (calm 0.55 … fidgety 1.45, 1 at 0.5). */
export const livelinessAmp = (liveliness: number): number => 0.55 + 0.9 * Math.min(1, Math.max(0, liveliness));

interface LifeEvent {
  start: number;
  h: [number, number, number];
}

/**
 * The events of `channel` that can touch time t: one per window of `length` s (the previous and the current
 * window), each with probability `prob`, starting between `from` and `from + span` of its window.
 */
export function windowEvents(seed: number, channel: number, t: number, length: number, prob: number, from = 0.1, span = 0.6): LifeEvent[] {
  const out: LifeEvent[] = [];
  const w = Math.floor(t / length);
  for (const k of [w - 1, w]) {
    if (hash3(seed, channel, k * 4) >= prob) continue;
    out.push({
      start: k * length + length * (from + span * hash3(seed, channel, k * 4 + 1)),
      h: [hash3(seed, channel, k * 4 + 2), hash3(seed, channel, k * 4 + 3), hash3(seed, channel + 7, k)],
    });
  }
  return out;
}

/** A hump 0 → 1 → 0 over [a, b] (sin²). */
function hump(a: number, b: number, t: number): number {
  if (t <= a || t >= b) return 0;
  const s = Math.sin((Math.PI * (t - a)) / (b - a));
  return s * s;
}

class Offsets {
  readonly map = new Map<string, Deg3>();
  add(bone: string, x: number, y: number, z: number): void {
    const v = this.map.get(bone);
    if (v) {
      v[0] += x;
      v[1] += y;
      v[2] += z;
    } else this.map.set(bone, [x, y, z]);
  }
}

/** Standing weight side at t: −1 on the right leg, +1 on the left, crossfading over 1.3 s at each window start. */
export function weightSide(seed: number, t: number, liveliness: number): number {
  const length = lerp(11, 5, liveliness);
  const w = Math.floor(t / length);
  const side = (k: number): number => (hash3(seed, 10, k) < 0.5 ? -1 : 1) * (0.6 + 0.4 * hash3(seed, 11, k));
  return lerp(side(w - 1), side(w), smoothstep((t - w * length) / 1.3));
}

/** Shoulder settle profile (degrees of shoulder rise) τ seconds into a settle of peak p: up, hold, dip, settle. */
export function settleProfile(tau: number, p: number): number {
  if (tau <= 0 || tau >= 1.3) return 0;
  if (tau < 0.22) return p * smoothstep(tau / 0.22);
  if (tau < 0.37) return p;
  if (tau < 0.6) return lerp(p, -0.25 * p, smoothstep((tau - 0.37) / 0.23));
  return -0.25 * p * (1 - smoothstep((tau - 0.6) / 0.7));
}

/** The idle life offsets at time t (empty when the weight is 0 or there is no posture). */
export function idleLife(input: IdleInput): IdleFrame {
  const { seed, t, posture } = input;
  const weight = Math.min(1, Math.max(0, input.weight));
  if (!posture || weight <= 1e-4) return EMPTY_IDLE;
  const liv = Math.min(1, Math.max(0, input.liveliness));
  const a = livelinessAmp(liv) * weight;
  const still = 1 - Math.min(1, Math.max(0, input.walking ?? 0));
  const o = new Offsets();
  const pelvis: Deg3 = [0, 0, 0];

  // Micro head motion: slow two-octave noise, 40 % neck, 60 % head.
  const yaw = 1.5 * a * noise2(seed, 1, t, 3.2);
  const pitch = 0.9 * a * noise2(seed, 2, t, 2.7);
  const roll = 0.7 * a * noise2(seed, 3, t, 3.6);
  o.add('neck_01', pitch * 0.4, yaw * 0.4, roll * 0.4);
  o.add('head', pitch * 0.6, yaw * 0.6, roll * 0.6);

  if (posture === 'stand') {
    const s = weightSide(seed, t, liv) * a * still;
    // Contrapposto: the loaded hip goes up and over the standing foot, the spine counters, the free knee relaxes.
    const hip = 2.0 * s;
    o.add('pelvis', 0, 0, hip);
    pelvis[0] += 0.011 * s;
    o.add('thigh_l', 0, 0, -hip);
    o.add('thigh_r', 0, 0, -hip);
    o.add('spine_01', 0, 0, -0.9 * s);
    o.add('spine_02', 0.6 * a * noise2(seed, 5, t, 5.5), 0, -0.6 * s);
    o.add('spine_03', 0, 0, -0.4 * s);
    const freeL = Math.max(0, -s);
    const freeR = Math.max(0, s);
    o.add('thigh_l', -3.5 * freeL, 0, 0);
    o.add('calf_l', 7 * freeL, 0, 0);
    o.add('thigh_r', -3.5 * freeR, 0, 0);
    o.add('calf_r', 7 * freeR, 0, 0);
  } else if (posture === 'sit') {
    o.add('spine_02', 0.8 * a * noise2(seed, 5, t, 5), 0, 0);
    o.add('spine_01', 0, 0, 0.5 * a * noise2(seed, 6, t, 6.5));
    // Re-sit: lift, slide back a little, settle; then drift forward again over a few seconds.
    for (const e of windowEvents(seed, 20, t, lerp(40, 14, liv), 0.7, 0.15, 0.6)) {
      const lift = hump(e.start, e.start + 1.2, t);
      const back = ramp(e.start + 0.3, e.start + 1.1, t) * (1 - ramp(e.start + 3.5, e.start + 6.5, t));
      pelvis[1] += 0.016 * lift * weight;
      pelvis[2] -= 0.015 * back * weight;
      o.add('spine_02', -3 * lift * weight, 0, 0);
      o.add('spine_03', -2 * lift * weight, 0, 0);
    }
  } else {
    // Follow-up #44: lying sway and shift turn about the body's long axis, the carried Y (the spine runs along it on the
    // back, the front and the side); carried Z is world vertical on the back (the body yawed on the floor).
    o.add('spine_02', 0, 0.4 * a * noise2(seed, 5, t, 6), 0);
    // Lying shift: the hips and chest roll a little to one side and back, about the edge they roll onto (the pelvis
    // rises by about what that edge would sink).
    for (const e of windowEvents(seed, 21, t, lerp(35, 12, liv), 0.7, 0.1, 0.6)) {
      const side = e.h[0] < 0.5 ? -1 : 1;
      const env = ramp(e.start, e.start + 1.2, t) * (1 - ramp(e.start + 3.5, e.start + 6, t)) * side * weight;
      o.add('pelvis', 0, 3 * env, 0);
      o.add('spine_02', 0, 1.3 * env, 0);
      o.add('spine_03', 0, 1 * env, 0);
      o.add('head', 0, 6 * env * (0.5 + e.h[1]), 0);
      if (!input.onSide) pelvis[1] += LYING_SHIFT_LIFT * Math.abs(env);
    }
  }

  // Shoulder settles (both, the left or the right shoulder).
  const shoulders = posture === 'lie' ? 0.4 : 1;
  for (const e of windowEvents(seed, 30, t, lerp(10, 4.5, liv), 0.75, 0.1, 0.6)) {
    const p = settleProfile(t - e.start, (2.5 + 2.5 * e.h[0]) * a * shoulders);
    if (p === 0) continue;
    const which = e.h[1];
    if (which < 0.7) o.add('clavicle_l', 0, 0, p);
    if (which < 0.4 || which >= 0.7) o.add('clavicle_r', 0, 0, -p);
  }

  // Finger fidgets per hand plus a slow soft curl.
  const fingers = { l: [0, 0, 0, 0, 0], r: [0, 0, 0, 0, 0] };
  (['l', 'r'] as const).forEach((side, i) => {
    const out = fingers[side];
    const curl = 3 * a * (0.5 + 0.5 * noise2(seed, 40 + i, t, 4));
    for (let f = 0; f < 5; f++) out[f] = curl;
    for (const e of windowEvents(seed, 50 + i, t, lerp(9, 3.5, liv), 0.65 * still, 0.1, 0.6)) {
      const length = 0.9 + 0.8 * e.h[0];
      const tau = t - e.start;
      if (tau <= 0 || tau >= length) continue;
      const taps = 1 + Math.floor(2.99 * e.h[1]);
      const s = Math.sin((Math.PI * taps * tau) / length);
      const amount = (12 + 10 * e.h[2]) * a * s * s;
      const pick = e.h[2];
      const add = (f: number, v: number): void => {
        out[f] = (out[f] ?? 0) + v;
      };
      if (pick < 0.45) add(1, amount);
      else if (pick < 0.7) add(2, amount);
      else if (pick < 0.85) add(0, amount * 0.8);
      else for (let f = 1; f < 5; f++) add(f, amount * 0.5);
    }
  });

  return { bones: [...o.map], pelvis, fingers };
}
