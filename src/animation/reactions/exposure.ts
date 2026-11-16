// QR7 (SPEC §43.7): smell exposure. How much gas reaches each character's nose over time, from the event's analytic
// particles (§22.1: every particle is a closed-form function of seed, index and t, so this is stateless too). Each
// particle carries an equal share of the event's gas (P6's effective amount: a silent one smells as much as it holds,
// however faint it looks) spread as a Gaussian puff a little wider than the visible one (the smell diffuses past the
// puff's edge as it ages). The nose concentration (gas per m³) is sampled at 30 Hz on a fixed grid of scene times:
// arrival (the first crossing of the notice threshold), peak and its time, time above the threshold and the dose
// (∫ c dt). Confinement is the caller's: a source counts only from `from` (a blanket release) and only `share` of it
// (a prank box leaks round its holes). Stink-line effects have no puffs: they smell as one rising plume. Pure.
import { buildParticleBuffers, createState, particleAt, type ParticleBuffers } from '../../particles/engine.ts';
import type { EmitterSpec, Vec3 } from '../../particles/params.ts';
import type { EmitterPath } from '../../particles/path.ts';
import { activeWindow } from '../../particles/schedule.ts';

export const EXPOSURE_HZ = 30;
/** Concentration (gas/m³) a nose notices: the arrival threshold. */
export const NOTICE_LEVEL = 0.005;
/** The smell spreads past the visible puff: σ = this × the puff size + the diffusion width (m) at its age. */
const PUFF_SIGMA = 0.45;
const diffusion = (age: number): number => 0.15 + 0.3 * Math.sqrt(Math.max(0, age));
const NORM = (2 * Math.PI) ** 1.5;
/** Longest window sampled after a source starts (s). */
export const MAX_WINDOW = 20;

export interface ExposureSource {
  spec: EmitterSpec;
  /** Where the emitter is over time (the same path the cloud is built from). */
  path: EmitterPath;
  /** Total gas this source carries (P6's effective amount; the wisp a share of it). */
  gas: number;
  /** A confined source counts from this time on (a blanket release); absent = from its start. */
  from?: number;
  /** 0–1: the share that gets out (a box leaks CONTAINER_LEAK round its holes); absent = 1. */
  share?: number;
}

export interface NoseTrack {
  id: string;
  /** World position of the nose at scene time t. */
  at: (t: number, out: Vec3) => Vec3;
}

export interface Exposure {
  id: string;
  /** Scene time the concentration first reaches NOTICE_LEVEL, or null (never). */
  arrival: number | null;
  /** Highest concentration (gas/m³) and when. */
  peak: number;
  peakT: number;
  /** Seconds above NOTICE_LEVEL. */
  duration: number;
  /** ∫ c dt (gas·s/m³). */
  dose: number;
}

export interface ExposureOptions {
  /** Last scene time sampled (the timeline end). */
  end: number;
  hz?: number;
  threshold?: number;
}

/** The [from, to] scene window a source can be smelled in. */
export function sourceWindow(s: ExposureSource, end: number): [number, number] {
  const [a, b] = activeWindow(s.spec.params, s.spec.mode, s.spec.start);
  const from = Math.max(a, s.from ?? a);
  return [from, Math.min(end, b, from + MAX_WINDOW)];
}

const empty = (id: string): Exposure => ({ id, arrival: null, peak: 0, peakT: 0, duration: 0, dose: 0 });

/** Gaussian density of `gas` with width σ at squared distance d². */
const puff = (gas: number, sigma: number, d2: number): number => (gas / (NORM * sigma * sigma * sigma)) * Math.exp(-d2 / (2 * sigma * sigma));

const pathFrame = { position: [0, 0, 0] as Vec3, quaternion: [0, 0, 0, 1] as [number, number, number, number] };

/**
 * The sources sampled on the 30 Hz grid: per frame, every live puff as (x, y, z, σ, gas). Independent of the noses,
 * so the viewport caches it per marker and only re-measures the noses when a character moves.
 */
export interface SampledCloud {
  hz: number;
  /** Grid index of the first frame (t = k / hz). */
  k0: number;
  frames: Float32Array[];
}

/** Puffs of one source at time t, appended to `out` (x, y, z, σ, gas). */
function sourcePuffs(s: ExposureSource, buffers: ParticleBuffers | null, t: number, out: number[]): void {
  const share = Math.max(0, Math.min(1, s.share ?? 1));
  if (share <= 0 || s.gas <= 0 || t < (s.from ?? -Infinity)) return;
  if (!buffers) {
    // Stink lines: one plume rising from the emitter at 0.3 m/s, widening with age.
    const age = t - s.spec.start;
    const [a, b] = activeWindow(s.spec.params, s.spec.mode, s.spec.start);
    if (t < a || t > b) return;
    s.path(Math.min(t, s.spec.start + 2), pathFrame);
    const p = pathFrame.position;
    out.push(p[0], p[1] + 0.3 * Math.min(age, 3), p[2], 0.2 + 0.3 * Math.sqrt(Math.max(0, age)), s.gas * share);
    return;
  }
  const g = (s.gas * share) / Math.max(1, buffers.count);
  const state = createState();
  for (let i = 0; i < buffers.count; i++) {
    const spawn = buffers.spawn[i] ?? 0;
    const age = t - spawn;
    if (age < 0 || age >= (buffers.life[i] ?? 0)) continue;
    particleAt(buffers, i, s.spec.params, t, state, s.spec.floor);
    const p = state.position;
    out.push(p[0], p[1], p[2], PUFF_SIGMA * state.size + diffusion(age), g);
  }
}

/** Builds a source's particle buffers (null for stink lines, which have no puffs). */
export function sourceBuffers(s: ExposureSource): ParticleBuffers | null {
  return s.spec.params.effect === 'stinkLines' ? null : buildParticleBuffers(s.spec, s.path);
}

/** Samples the sources on the fixed grid k / hz from the first one's start to the last one's end (capped at `end`). */
export function sampleCloud(sources: readonly ExposureSource[], o: Pick<ExposureOptions, 'end' | 'hz'>): SampledCloud {
  const hz = o.hz ?? EXPOSURE_HZ;
  if (!sources.length) return { hz, k0: 0, frames: [] };
  const windows = sources.map((s) => sourceWindow(s, o.end));
  const from = Math.min(...windows.map((w) => w[0]));
  const to = Math.max(...windows.map((w) => w[1]));
  if (!(to > from)) return { hz, k0: 0, frames: [] };
  const buffers = sources.map(sourceBuffers);
  const k0 = Math.ceil(from * hz - 1e-9);
  const k1 = Math.floor(to * hz + 1e-9);
  const frames: Float32Array[] = [];
  const list: number[] = [];
  for (let k = k0; k <= k1; k++) {
    const t = k / hz;
    list.length = 0;
    sources.forEach((s, i) => {
      const w = windows[i]!;
      if (t >= w[0] - 1e-9 && t <= w[1] + 1e-9) sourcePuffs(s, buffers[i] ?? null, t, list);
    });
    frames.push(Float32Array.from(list));
  }
  return { hz, k0, frames };
}

/** The concentration of one sampled frame at a point. */
function frameConcentration(frame: Float32Array, n: Vec3): number {
  let c = 0;
  for (let j = 0; j + 4 < frame.length + 1; j += 5) {
    const sigma = frame[j + 3]!;
    const d2 = (n[0] - frame[j]!) ** 2 + (n[1] - frame[j + 1]!) ** 2 + (n[2] - frame[j + 2]!) ** 2;
    if (d2 < 16 * sigma * sigma) c += puff(frame[j + 4]!, sigma, d2);
  }
  return c;
}

const r3 = (v: number): number => Math.round(v * 1000) / 1000;

/** One nose's exposure to a sampled cloud. */
export function exposureOf(cloud: SampledCloud, nose: NoseTrack, threshold = NOTICE_LEVEL): Exposure {
  const e = empty(nose.id);
  const pos: Vec3 = [0, 0, 0];
  const dt = 1 / cloud.hz;
  let prev = 0;
  cloud.frames.forEach((frame, i) => {
    const t = (cloud.k0 + i) / cloud.hz;
    const c = frame.length ? frameConcentration(frame, nose.at(t, pos)) : 0;
    if (c > e.peak) {
      e.peak = c;
      e.peakT = t;
    }
    e.dose += c * dt;
    if (c >= threshold) {
      e.duration += dt;
      if (e.arrival === null) {
        // Linear crossing between the previous sample and this one.
        const f = i > 0 && c > prev ? (threshold - prev) / (c - prev) : 1;
        e.arrival = i > 0 ? t - dt + Math.min(1, Math.max(0, f)) * dt : t;
      }
    }
    prev = c;
  });
  e.peak = r3(e.peak);
  e.peakT = r3(e.peakT);
  e.duration = r3(e.duration);
  e.dose = r3(e.dose);
  if (e.arrival !== null) e.arrival = r3(e.arrival);
  return e;
}

/**
 * The exposure of every nose to the sources, sampled at `hz` (default 30) on the fixed grid k / hz from the first
 * source's start to the last one's end (capped at `end`). Pure: the same inputs give the same numbers.
 */
export function exposures(sources: readonly ExposureSource[], noses: readonly NoseTrack[], o: ExposureOptions): Exposure[] {
  if (!sources.length || !noses.length) return noses.map((n) => empty(n.id));
  const cloud = sampleCloud(sources, o);
  return noses.map((n) => exposureOf(cloud, n, o.threshold));
}

/** The concentration at one point at one time (QA and tests). */
export function concentrationAt(sources: readonly ExposureSource[], point: Vec3, t: number): number {
  const list: number[] = [];
  for (const s of sources) {
    const w = sourceWindow(s, Infinity);
    if (t >= w[0] && t <= w[1]) sourcePuffs(s, sourceBuffers(s), t, list);
  }
  return frameConcentration(Float32Array.from(list), point);
}
