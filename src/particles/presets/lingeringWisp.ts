// Lingering fart wisp (P5, SPEC §22.3, §22.4d): after the cloud, a thin thread of smoke keeps rising from the fart
// source between the glutes, curling like incense smoke instead of puffing. Pure and deterministic (§22.1): every
// particle is a closed-form function of (seed, index, t) plus the emitter path.
// - Emission: continuous, about 12/s at viewing distance (up to 3× as many in close-ups, picked by a stratified rank so
//   the count is a pure function of the camera distance), with a soft ramp in and a fading tail (`wispEnvelope`).
// - Attachment: each particle sits in the source's frame (pelvis) at the current time while young, and is released
//   into world space over the second half of its life (`releaseLag`: the frame is sampled at t − lag(age)), so the
//   wisp stays on the hips when the character walks, sits or turns, and only its tip trails behind.
// - Motion: a tiny push along a narrow cone in the source's space, a short buoyant rise (about 15–25 cm) in world up,
//   and a coherent curl (a travelling wave along the column, growing with height) plus a little per-particle width.
import { hash01, hashSigned } from '../hash.ts';
import { opacityAt, sizeAt } from '../palettes.ts';
import type { EmissionMode, EmitterParams, EmitterSpec, Vec3 } from '../params.ts';
import { MAX_PER_EMITTER } from '../params.ts';
import { copyFrame, createFrame, type EmitterPath, lerpFrame, type PathFrame, type Quat } from '../path.ts';
import { particleCount, spawnTime } from '../schedule.ts';

export const WISP_PRESET_ID = 'lingering-wisp';

/** Particles per second at viewing distance (SPEC: about 8–15/s). */
export const WISP_BASE_RATE = 12;
/** Close-ups draw up to this many times the base rate. */
export const WISP_CLOSE_FACTOR = 3;
/** Camera distance (m) at or below which the full close-up count draws, and at or beyond which only the base count. */
export const WISP_NEAR = 0.8;
export const WISP_FAR = 3;
/** Soft edge of the rank cut-off (no particle pops when the camera moves). */
export const RANK_SOFT = 0.05;
/** Soft particles: the wisp fades within this distance of the body and clothes behind it (m). */
export const WISP_SOFT_DISTANCE = 0.05;
/** Quad length over width (an elongated strand). */
export const WISP_ELONGATION = 2.6;
/** Height (m) at which the curl reaches its full amplitude. */
export const CURL_HEIGHT = 0.2;

/** The wisp's own params (effect 'wisp'); sizes barely grow, the rise comes from the (negative) gravity. */
export const WISP_PARAMS: EmitterParams = {
  effect: 'wisp', palette: 'green', direction: [0, 0.6, -1], count: 60, lifetimeMin: 1.5, lifetimeMax: 2.5,
  sizeStart: 0.03, sizeEnd: 0.04, sizeJitter: 0.3, opacity: 0.3, fadeIn: 0.15, fadeOut: 0.55, speed: 0.05,
  speedJitter: 0.4, cone: 8, spread: 0.006, gravity: -0.07, drag: 3, turbulence: 0.035, turbulenceFreq: 0.45,
  spin: 0, fogDensity: 0,
};
export const WISP_MODE: EmissionMode = { type: 'continuous', rate: WISP_BASE_RATE, duration: 5 };

/** The aftermath option of a fart event (SPEC §22.3): on by default for new events, 5 s, strength 1. */
export interface LingerSettings {
  enabled: boolean;
  /** Seconds the wisp keeps coming. */
  duration: number;
  /** Opacity (and a little thickness) factor, 0–2. */
  strength: number;
}

export const DEFAULT_LINGER: Readonly<LingerSettings> = { enabled: true, duration: 5, strength: 1 };
export const LINGER_DURATION_RANGE = [0.5, 20] as const;
export const LINGER_STRENGTH_RANGE = [0, 2] as const;

const clamp = (v: number, lo: number, hi: number, fallback: number): number =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

export function sanitizeLinger(l: Partial<LingerSettings> | undefined): LingerSettings {
  return {
    enabled: l?.enabled ?? DEFAULT_LINGER.enabled,
    duration: clamp(l?.duration ?? DEFAULT_LINGER.duration, LINGER_DURATION_RANGE[0], LINGER_DURATION_RANGE[1], DEFAULT_LINGER.duration),
    strength: clamp(l?.strength ?? DEFAULT_LINGER.strength, LINGER_STRENGTH_RANGE[0], LINGER_STRENGTH_RANGE[1], DEFAULT_LINGER.strength),
  };
}

const smooth = (e0: number, e1: number, x: number): number => {
  if (e1 <= e0) return x < e0 ? 0 : 1;
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/**
 * When the main cloud thins out (scene seconds): its last spawn plus the part of the shortest life before it starts
 * fading (stink lines: when the lines stop). The wisp starts there.
 */
export function cloudThinsAt(cloud: Pick<EmitterSpec, 'params' | 'mode' | 'start'>): number {
  const { params: p, mode, start } = cloud;
  if (p.effect === 'stinkLines') return start + (mode.type === 'continuous' ? mode.duration : 0);
  const n = particleCount(p, mode);
  // P6: a curved emission (build-up, sputter…) ends by its duration.
  const last = mode.type === 'burst' ? start + 0.05 : mode.curve ? start + mode.duration : start + Math.max(0, n - 1) / mode.rate;
  return last + p.lifetimeMin * Math.max(0, 1 - p.fadeOut);
}

/** Ramp-in time of the emission (s). */
export const RAMP_IN = 0.6;

/**
 * Emission envelope (0–1) of a particle spawned `s` seconds after the wisp started, for an emission of `duration`
 * seconds: a soft ramp in, then a tail that thins out over the last 45% (at most 2 s).
 */
export function wispEnvelope(s: number, duration: number): number {
  if (s < 0 || s > duration) return 0;
  const out = Math.min(2, 0.45 * duration);
  return smooth(0, Math.min(RAMP_IN, duration * 0.3), s) * (1 - smooth(duration - out, duration, s));
}

/** Share of the close-up particles that draw at a camera distance (1/WISP_CLOSE_FACTOR … 1). */
export function wispDensity(distance: number): number {
  const lo = 1 / WISP_CLOSE_FACTOR;
  if (!Number.isFinite(distance)) return lo;
  return lo + (1 - lo) * (1 - smooth(WISP_NEAR, WISP_FAR, distance));
}

/** Stratified rank of particle i (golden-ratio sequence): any density keeps an even spread over time. */
export function wispRank(seed: number, index: number): number {
  const x = index * 0.6180339887498949 + hash01(seed, 0, 41);
  return x - Math.floor(x);
}

/** Opacity factor of a particle of `rank` at a density (soft cut-off; everything draws at density 1). */
export function rankVisibility(rank: number, density: number): number {
  return Math.min(1, Math.max(0, (density * (1 + RANK_SOFT) - rank) / RANK_SOFT));
}

/** Where the release blend starts and how long it takes, as fractions of the particle's life. */
export const RELEASE_START = 0.5;
export const RELEASE_WIDTH = 0.4;

/**
 * Attachment lag (seconds) of a particle of age `a` and life `life`: its frame is the source's frame at t − lag. Zero
 * while young (attached), then it grows with slope smoothstep (0 → 1), so the frame time stops advancing: released.
 * The integral of the smoothstep: lag' ∈ [0, 1], continuous and smooth.
 */
export function releaseLag(a: number, life: number): number {
  const a0 = RELEASE_START * life;
  const w = Math.max(1e-6, RELEASE_WIDTH * life);
  if (a <= a0) return 0;
  const x = Math.min(1, (a - a0) / w);
  return w * (x * x * x - (x * x * x * x) / 2) + Math.max(0, a - a0 - w);
}

/** Weight of the attached frame (1 = follows the source now, 0 = released). */
export function attachWeight(a: number, life: number): number {
  return 1 - smooth(RELEASE_START * life, (RELEASE_START + RELEASE_WIDTH) * life, a);
}

/** Buoyant rise (m) at age a: a steady part plus a slow acceleration (gravity < 0 rises). */
export function wispRise(gravity: number, a: number): number {
  return -gravity * a * (0.5 * a + 0.4);
}

/** Per-emitter curl constants from the seed: wave numbers (rad/m) and phases. */
export function curlConstants(seed: number): [number, number, number, number] {
  return [40 + 20 * hash01(seed, 1, 42), 85 + 30 * hash01(seed, 2, 42), hash01(seed, 3, 42) * Math.PI * 2, hash01(seed, 4, 42) * Math.PI * 2];
}

/**
 * Lateral curl (world x, z) of the column at height h and scene time t: a travelling wave up the column whose
 * amplitude grows with height (incense smoke). Mirrors `wispCurl` in wispShaders.ts.
 */
export function wispCurl(h: number, t: number, turbulence: number, freq: number, c: readonly number[], out: [number, number] = [0, 0]): [number, number] {
  const hn = Math.max(0, h) / CURL_HEIGHT;
  const amp = turbulence * hn ** 1.25;
  const w = 2 * Math.PI * freq;
  const k1 = c[0] ?? 50;
  const k2 = c[1] ?? 100;
  const p1 = c[2] ?? 0;
  const p2 = c[3] ?? 0;
  out[0] = amp * (Math.sin(k1 * h - w * t + p1) + 0.35 * Math.sin(k2 * h - 1.7 * w * t + p2));
  out[1] = amp * (Math.cos(0.83 * k1 * h - 0.9 * w * t + p2) + 0.35 * Math.sin(1.1 * k2 * h - 1.3 * w * t + p1));
  return out;
}

/** The mode the buffers are built with: the close-up count (the runtime draws a share of it by distance). */
export function wispBuildMode(mode: EmissionMode, count: number): { mode: EmissionMode; count: number } {
  if (mode.type === 'burst') return { mode, count: Math.min(MAX_PER_EMITTER, Math.round(count * WISP_CLOSE_FACTOR)) };
  const rate = Math.min(mode.rate * WISP_CLOSE_FACTOR, MAX_PER_EMITTER / Math.max(0.05, mode.duration));
  return { mode: { ...mode, rate }, count: Math.min(MAX_PER_EMITTER, Math.ceil(rate * mode.duration - 1e-9)) };
}

export interface WispBuffers {
  count: number;
  /** 1: spawn time; 1: lifetime. */
  spawn: Float32Array;
  life: Float32Array;
  /** 3: origin in the source's frame; 3: initial velocity in the source's frame. */
  origin: Float32Array;
  velocity: Float32Array;
  /** 2: start and end size. */
  size: Float32Array;
  /** 2: palette pick, rank. */
  look: Float32Array;
  /** 3: width offset angle, width share, spare phase. */
  phase: Float32Array;
  /** 1: emission envelope. */
  env: Float32Array;
}

const CH = { life: 51, dirU: 52, dirV: 53, speed: 54, size: 55, pick: 56, ox: 57, oy: 58, oz: 59, px: 60, py: 61, pz: 62 } as const;

function coneDir(axis: Vec3, coneDeg: number, u: number, v: number): Vec3 {
  const cosMax = Math.cos((Math.min(180, Math.max(0, coneDeg)) * Math.PI) / 180);
  const cosT = 1 - u * (1 - cosMax);
  const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
  const phi = 2 * Math.PI * v;
  const [ax, ay, az] = axis;
  const helper: Vec3 = Math.abs(ay) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let bx = helper[1] * az - helper[2] * ay;
  let by = helper[2] * ax - helper[0] * az;
  let bz = helper[0] * ay - helper[1] * ax;
  const bl = Math.hypot(bx, by, bz) || 1;
  bx /= bl; by /= bl; bz /= bl;
  const cx = ay * bz - az * by;
  const cy = az * bx - ax * bz;
  const cz = ax * by - ay * bx;
  const a = sinT * Math.cos(phi);
  const b = sinT * Math.sin(phi);
  return [ax * cosT + bx * a + cx * b, ay * cosT + by * a + cy * b, az * cosT + bz * a + cz * b];
}

/** Per-particle constants of a wisp (same spec = same buffers). Positions are in the source's frame. */
export function buildWispBuffers(spec: EmitterSpec, reuse?: WispBuffers): WispBuffers {
  const { params: p, seed, start } = spec;
  const s = Math.max(0.01, spec.sizeScale);
  const { mode, count } = wispBuildMode(spec.mode, p.count);
  const out: WispBuffers = reuse && reuse.spawn.length >= count ? { ...reuse, count } : {
    count, spawn: new Float32Array(count), life: new Float32Array(count), origin: new Float32Array(count * 3),
    velocity: new Float32Array(count * 3), size: new Float32Array(count * 2), look: new Float32Array(count * 2),
    phase: new Float32Array(count * 3), env: new Float32Array(count),
  };
  const len = Math.hypot(...p.direction) || 1;
  const axis: Vec3 = [p.direction[0] / len, p.direction[1] / len, p.direction[2] / len];
  const duration = mode.type === 'continuous' ? mode.duration : 0;
  for (let i = 0; i < count; i++) {
    const ts = spawnTime(mode, start, seed, i);
    out.spawn[i] = ts;
    out.life[i] = p.lifetimeMin + (p.lifetimeMax - p.lifetimeMin) * hash01(seed, i, CH.life);
    const d = coneDir(axis, p.cone, hash01(seed, i, CH.dirU), hash01(seed, i, CH.dirV));
    const speed = Math.max(0, p.speed * (1 + p.speedJitter * hashSigned(seed, i, CH.speed)));
    const r = p.spread * s * Math.cbrt(hash01(seed, i, CH.ox));
    const o = coneDir([0, 1, 0], 180, hash01(seed, i, CH.oy), hash01(seed, i, CH.oz));
    for (let k = 0; k < 3; k++) {
      out.velocity[i * 3 + k] = (d[k] ?? 0) * speed;
      out.origin[i * 3 + k] = (o[k] ?? 0) * r;
    }
    const jitter = 1 + p.sizeJitter * hashSigned(seed, i, CH.size) * 0.5;
    out.size[i * 2] = p.sizeStart * s * jitter;
    out.size[i * 2 + 1] = p.sizeEnd * s * jitter;
    out.look[i * 2] = hash01(seed, i, CH.pick) < 0.5 ? 0 : 1;
    out.look[i * 2 + 1] = wispRank(seed, i);
    out.phase[i * 3] = hash01(seed, i, CH.px) * Math.PI * 2;
    out.phase[i * 3 + 1] = hash01(seed, i, CH.py);
    out.phase[i * 3 + 2] = hash01(seed, i, CH.pz) * Math.PI * 2;
    out.env[i] = mode.type === 'continuous' ? wispEnvelope(ts - start, duration) : 1;
  }
  return out;
}

/** Half-width (m) of the thread at height h for a particle's width share (0–1). */
export function wispWidth(h: number, share: number): number {
  return (0.003 + 0.012 * Math.max(0, h) / CURL_HEIGHT) * share;
}

const tmpFrame: PathFrame = createFrame();
const tmpNow: PathFrame = createFrame();

/**
 * The frame particle (age a, life) sits in at scene time t: the source's path at t − releaseLag, corrected by the
 * difference between the live frame `now` and the path at t while it is attached (the recorded path is on the 30 Hz
 * grid; the live frame is exact), fading out as it is released.
 */
export function wispFrame(path: EmitterPath, now: PathFrame, t: number, a: number, life: number, out: PathFrame): PathFrame {
  path(t - releaseLag(a, life), out);
  const w = attachWeight(a, life);
  if (w <= 0) return out;
  path(t, tmpNow);
  for (let k = 0; k < 3; k++) out.position[k] = (out.position[k] ?? 0) + ((now.position[k] ?? 0) - (tmpNow.position[k] ?? 0)) * w;
  copyFrame(out, tmpFrame);
  return lerpFrame(tmpFrame, { position: tmpFrame.position, quaternion: now.quaternion }, w, out);
}

export interface WispState {
  alive: boolean;
  position: Vec3;
  size: number;
  /** Before the camera-distance visibility. */
  opacity: number;
}

/** Height of the particle above where it left the source (m): the buoyant rise. */
export const wispHeight = (params: Pick<EmitterParams, 'gravity'>, a: number): number => wispRise(params.gravity, a);

const tmpCurl: [number, number] = [0, 0];
const tmpLocal: Vec3 = [0, 0, 0];
const tmpWorld: Vec3 = [0, 0, 0];

/** Particle i at scene time t in the frame `frame` (the CPU mirror of the wisp vertex shader). */
export function wispParticleAt(b: WispBuffers, i: number, params: EmitterParams, t: number, frame: PathFrame, curl: readonly number[],
  out: WispState = { alive: false, position: [0, 0, 0], size: 0, opacity: 0 }): WispState {
  const spawn = b.spawn[i] ?? 0;
  const life = b.life[i] ?? 1;
  const a = t - spawn;
  out.alive = a >= 0 && a < life;
  if (!out.alive) {
    out.opacity = 0;
    out.size = 0;
    return out;
  }
  const u = a / life;
  const travel = params.drag > 1e-4 ? (1 - Math.exp(-params.drag * a)) / params.drag : a;
  for (let k = 0; k < 3; k++) tmpLocal[k] = (b.origin[i * 3 + k] ?? 0) + (b.velocity[i * 3 + k] ?? 0) * travel;
  rotateVec(tmpLocal, frame.quaternion, tmpWorld);
  const h = wispRise(params.gravity, a);
  wispCurl(h, t, params.turbulence, params.turbulenceFreq, curl, tmpCurl);
  const angle = b.phase[i * 3] ?? 0;
  const width = wispWidth(h, b.phase[i * 3 + 1] ?? 0);
  out.position[0] = frame.position[0] + tmpWorld[0] + tmpCurl[0] + Math.cos(angle) * width;
  out.position[1] = frame.position[1] + tmpWorld[1] + h;
  out.position[2] = frame.position[2] + tmpWorld[2] + tmpCurl[1] + Math.sin(angle) * width;
  out.size = sizeAt(u, b.size[i * 2] ?? 0, b.size[i * 2 + 1] ?? 0) * (0.7 + 0.3 * (b.env[i] ?? 1));
  out.opacity = opacityAt(u, params.opacity, params.fadeIn, params.fadeOut) * (b.env[i] ?? 1);
  return out;
}

function rotateVec(v: Vec3, q: Quat, out: Vec3): Vec3 {
  const [x, y, z] = v;
  const [qx, qy, qz, qw] = q;
  const tx = 2 * (qy * z - qz * y);
  const ty = 2 * (qz * x - qx * z);
  const tz = 2 * (qx * y - qy * x);
  out[0] = x + qw * tx + (qy * tz - qz * ty);
  out[1] = y + qw * ty + (qz * tx - qx * tz);
  out[2] = z + qw * tz + (qx * ty - qy * tx);
  return out;
}
