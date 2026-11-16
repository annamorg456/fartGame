// Emission schedule (SPEC §22.1): when each particle spawns. Burst: N particles at t0 with up to 50 ms of seeded
// jitter. Continuous: rate r over duration D, particle i at t0 + i/r. Pure functions of (mode, start, seed, index).
import { curveShare, curveTime } from './envelope.ts';
import { hash01 } from './hash.ts';
import { type EmissionMode, type EmitterParams, MAX_PER_EMITTER, MAX_STINK_LINES } from './params.ts';

export const BURST_JITTER = 0.05;

/** Number of particles an emitter spawns (capped by the per-emitter budget). */
export function particleCount(params: Pick<EmitterParams, 'count' | 'effect'>, mode: EmissionMode): number {
  if (params.effect === 'stinkLines') return Math.max(1, Math.min(MAX_STINK_LINES, Math.round(params.count)));
  if (mode.type === 'burst') return Math.max(0, Math.min(MAX_PER_EMITTER, Math.round(params.count)));
  return Math.max(0, Math.min(MAX_PER_EMITTER, Math.ceil(mode.rate * mode.duration - 1e-9)));
}

/** Particles of a continuous emission (before the effect's own caps). */
const continuousCount = (mode: { rate: number; duration: number }): number =>
  Math.max(1, Math.min(MAX_PER_EMITTER, Math.ceil(mode.rate * mode.duration - 1e-9)));

/** Spawn time of particle `index` (scene seconds). P6: a curve spawns by the inverse of its cumulative rate. */
export function spawnTime(mode: EmissionMode, start: number, seed: number, index: number): number {
  if (mode.type === 'burst') return start + hash01(seed, index, 0) * BURST_JITTER;
  if (mode.curve) return start + mode.duration * curveTime(mode.curve, index / continuousCount(mode), mode.duration, seed);
  return start + index / mode.rate;
}

/** Time of the last spawn. */
export function lastSpawn(mode: EmissionMode, start: number, count: number, seed = 0): number {
  if (count <= 0) return start;
  if (mode.type === 'burst') return start + BURST_JITTER;
  if (mode.curve) return spawnTime(mode, start, seed, count - 1);
  return start + (count - 1) / mode.rate;
}

/** [first spawn, last death]: outside it the emitter shows nothing. */
export function activeWindow(params: Pick<EmitterParams, 'lifetimeMax' | 'count' | 'effect'>, mode: EmissionMode, start: number): [number, number] {
  if (params.effect === 'stinkLines') {
    const end = mode.type === 'continuous' ? start + mode.duration : start;
    return [start, end + params.lifetimeMax];
  }
  const count = particleCount(params, mode);
  // P6: a curve's last spawn is at most the end of its duration.
  const last = mode.type === 'continuous' && mode.curve ? Math.max(start, start + mode.duration) : lastSpawn(mode, start, count);
  return [start, last + params.lifetimeMax];
}

export function isActive(params: Pick<EmitterParams, 'lifetimeMax' | 'count' | 'effect'>, mode: EmissionMode, start: number, t: number): boolean {
  const [a, b] = activeWindow(params, mode, start);
  return t >= a && t <= b;
}

/**
 * Index range [first, last] of particles that may be alive at t (spawned and younger than the longest lifetime), or
 * null. Burst emitters: every particle while active.
 */
export function aliveRange(mode: EmissionMode, start: number, count: number, lifetimeMax: number, t: number, seed = 0): [number, number] | null {
  if (count <= 0) return null;
  if (mode.type === 'burst') {
    return t >= start && t <= start + BURST_JITTER + lifetimeMax ? [0, count - 1] : null;
  }
  if (mode.curve) {
    // Spawns are monotonic in the index (envelope.ts), so the live ones are a contiguous range.
    const n = continuousCount(mode);
    const share = (x: number): number => curveShare(mode.curve, (x - start) / mode.duration, mode.duration, seed) * n;
    const first = Math.max(0, Math.ceil(share(t - lifetimeMax) - 1e-9));
    const last = Math.min(count - 1, Math.floor(share(t) + 1e-9));
    return first <= last && t >= start ? [first, last] : null;
  }
  const first = Math.max(0, Math.ceil((t - lifetimeMax - start) * mode.rate - 1e-9));
  const last = Math.min(count - 1, Math.floor((t - start) * mode.rate + 1e-9));
  return first <= last ? [first, last] : null;
}

/** Upper bound of live particles at t (budget checks and the HUD). */
export function aliveCount(mode: EmissionMode, start: number, count: number, lifetimeMax: number, t: number, seed = 0): number {
  const r = aliveRange(mode, start, count, lifetimeMax, t, seed);
  return r ? r[1] - r[0] + 1 : 0;
}
