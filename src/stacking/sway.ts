// Deterministic stack sway (SPEC §29.5, S3). Each level rotates around its anchor by
//   amount(t) · gain(L) · (noise(seed + L, t·freq) + Σ impulses A·e^(−ζω(t−tᵢ))·sin(ω(t−tᵢ)))
// as two angles (pitch about the anchor frame's X, roll about its Z). The rotations compound up the stack (each level
// rides the swaying one below), so the top wobbles most. Impulses (closed-form damped oscillations) start at join,
// leave, fart and collapse (S4) events. Pure: every value is a function of t, so scrubbing and rendering give the same sway.
import { hash01 } from '../particles/hash.ts';

/** Per-stack sway settings (stored on the stack's base character; `amount` is keyframeable). */
export interface StackSway {
  /** 0 = still, 1 = natural, up to 3 = very wobbly. */
  amount: number;
  /** Hz of the noise and of the impulse oscillation. */
  freq: number;
  /** Damping ratio ζ of the impulses (0.05 = rings long, 1 = dies at once). */
  damping: number;
  seed: number;
}

export const DEFAULT_SWAY: Readonly<StackSway> = { amount: 1, freq: 0.6, damping: 0.3, seed: 0 };
export const SWAY_RANGES = {
  amount: [0, 3], freq: [0.1, 3], damping: [0.05, 1], seed: [0, 999_999],
} as const satisfies Record<keyof StackSway, readonly [number, number]>;

/** Noise swing (degrees) at gain 1 and amount 1. */
export const NOISE_DEG = 3.5;
/** Impulse amplitudes (degrees at gain 1 and amount 1). */
export const IMPULSE_DEG = { join: 6, leave: 4, fart: 5, collapse: 9 } as const;
export type ImpulseKind = keyof typeof IMPULSE_DEG;
/** An impulse is dropped once its envelope is below 1 % (keeps long timelines cheap). */
const IMPULSE_CUTOFF = Math.log(100);

export interface SwayImpulse {
  /** Scene time it starts, seconds. */
  t: number;
  /** Degrees at gain 1 and amount 1. */
  amplitude: number;
  /** Direction of the push in the anchor plane (radians: 0 = pitch forward, π/2 = roll). */
  direction: number;
}

const clamp = (v: number, [lo, hi]: readonly [number, number]): number => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));

export function clampSway(s: Partial<StackSway> | undefined): StackSway {
  const v = { ...DEFAULT_SWAY, ...s };
  return {
    amount: clamp(v.amount, SWAY_RANGES.amount), freq: clamp(v.freq, SWAY_RANGES.freq),
    damping: clamp(v.damping, SWAY_RANGES.damping), seed: Math.round(clamp(v.seed, SWAY_RANGES.seed)),
  };
}

/** Level gain: about quadratic, level 1 almost still, level 6 wobbly (1). The base (0) never sways. */
export function levelGain(level: number): number {
  if (level <= 0) return 0;
  const u = Math.min(level, 6) / 6;
  return 0.06 + 0.94 * u * u;
}

const fade = (u: number): number => u * u * u * (u * (u * 6 - 15) + 10);

/** Smooth 1D value noise in [−1, 1] (quintic fade between seeded lattice values). */
export function noise1(seed: number, x: number, channel: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const a = hash01(seed, i, channel) * 2 - 1;
  const b = hash01(seed, i + 1, channel) * 2 - 1;
  return a + (b - a) * fade(f);
}

/** Two octaves of noise, normalised to about [−1, 1]. */
function fbm(seed: number, x: number, channel: number): number {
  return (noise1(seed, x, channel) + 0.5 * noise1(seed + 101, x * 2.13 + 7.1, channel)) / 1.5;
}

/** One impulse's closed-form damped oscillation at t (0 before it starts). */
export function impulseValue(impulse: SwayImpulse, t: number, freq: number, damping: number): number {
  const dt = t - impulse.t;
  if (dt < 0) return 0;
  const omega = 2 * Math.PI * Math.max(0.05, freq);
  const decay = damping * omega * dt;
  if (decay > IMPULSE_CUTOFF) return 0;
  return impulse.amplitude * Math.exp(-decay) * Math.sin(omega * dt);
}

export interface SwayAngles {
  /** Degrees about the anchor frame's X axis. */
  pitch: number;
  /** Degrees about the anchor frame's Z axis. */
  roll: number;
}

/**
 * The sway of stack level `level` at scene time t. `amount` is the sampled (keyframed) amount at t; `stackSeed`
 * mixes in the stack (its base id hash) so two stacks with the same settings do not move alike.
 */
export function swayAngles(sway: StackSway, level: number, t: number, impulses: readonly SwayImpulse[], stackSeed = 0): SwayAngles {
  const gain = levelGain(level) * Math.max(0, sway.amount);
  if (gain <= 0) return { pitch: 0, roll: 0 };
  const seed = (sway.seed ^ stackSeed) + level * 7919;
  const x = t * sway.freq;
  let pitch = NOISE_DEG * fbm(seed, x, 1);
  let roll = NOISE_DEG * fbm(seed, x + 31.7, 2);
  for (const impulse of impulses) {
    // Upper levels respond a little later and with their own phase, so the stack ripples instead of moving as one.
    const lag = 0.04 * level;
    const v = impulseValue({ ...impulse, t: impulse.t + lag }, t, sway.freq * (1 + 0.05 * level), sway.damping);
    if (v === 0) continue;
    pitch += v * Math.cos(impulse.direction);
    roll += v * Math.sin(impulse.direction);
  }
  return { pitch: pitch * gain, roll: roll * gain };
}

/** A seeded push direction for impulse i of a stack. */
export function impulseDirection(seed: number, index: number): number {
  return hash01(seed, index, 9) * Math.PI * 2;
}

/** Impulses of a stack from its events, in time order (direction seeded per event). */
export function swayImpulses(events: ReadonlyArray<{ t: number; kind: ImpulseKind; strength?: number; key: string }>, seed: number): SwayImpulse[] {
  return [...events]
    .sort((a, b) => a.t - b.t || a.key.localeCompare(b.key))
    .map((e) => ({
      t: e.t,
      amplitude: IMPULSE_DEG[e.kind] * Math.sqrt(Math.max(0.25, e.strength ?? 1)),
      direction: impulseDirection(seed, keyHash(e.key)),
    }));
}

/** Stable small hash of a string (FNV-1a), for seeds and directions. */
export function keyHash(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return (h >>> 0) % 1_000_003;
}
