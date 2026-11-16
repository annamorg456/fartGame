// QR4 (SPEC §43.4): seeded, stateless noise for the life layers. Every value is a pure function of (seed, channel,
// index or time), so scrubbing, live playback and offline renders agree. Pure.
import { blinkHash } from '../../character/head/blink.ts';

/** Deterministic hash of (seed, channel, index) to [0, 1). */
export function hash3(seed: number, channel: number, index: number): number {
  return blinkHash((seed ^ Math.imul(channel | 0, 0x27d4eb2d)) >>> 0, index | 0);
}

/** Hash to [-1, 1). */
export function signedHash(seed: number, channel: number, index: number): number {
  return hash3(seed, channel, index) * 2 - 1;
}

export const smoothstep = (x: number): number => {
  const c = Math.min(1, Math.max(0, x));
  return c * c * (3 - 2 * c);
};

/** Smoothstep of t from a to b (0 before a, 1 after b). */
export function ramp(a: number, b: number, t: number): number {
  return b <= a ? (t >= b ? 1 : 0) : smoothstep((t - a) / (b - a));
}

/**
 * Smooth value noise in [-1, 1]: seeded values on a lattice of `period` seconds, interpolated with a quintic fade (C2,
 * no visible kinks at the lattice points).
 */
export function valueNoise(seed: number, channel: number, t: number, period: number): number {
  const x = t / period;
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  const a = signedHash(seed, channel, i);
  const b = signedHash(seed, channel, i + 1);
  return a + (b - a) * u;
}

/** Two octaves of value noise (periods p and p / 2.3), normalised to about [-1, 1]. */
export function noise2(seed: number, channel: number, t: number, period: number): number {
  return (valueNoise(seed, channel, t, period) * 0.7 + valueNoise(seed, channel + 101, t, period / 2.3) * 0.3);
}

export const lerp = (a: number, b: number, x: number): number => a + (b - a) * x;
