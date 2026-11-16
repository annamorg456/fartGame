// Stateless analytic particles (SPEC §22.1). Each particle's state is a closed-form function of (seed, index, t):
// `buildParticleBuffers` turns the seed, the schedule and the emitter path into per-particle constants (spawn time,
// lifetime, world origin and initial velocity, sizes, rotation, palette pick, turbulence phases), uploaded once as
// instanced attributes. The vertex shader (shaders.ts) evaluates the motion at the current t; `particleAt` is the same
// math on the CPU (tests, the QA page and budget checks). No per-frame simulation state, so any frame, scrub order
// and frame rate give the same image.
import { floorClamp } from './floor.ts';
import { hash01, hashSigned } from './hash.ts';
import type { EmitterParams, EmitterSpec, Vec3 } from './params.ts';
import { opacityAt, paletteColor, palettePair, sizeAt } from './palettes.ts';
import { createFrame, type EmitterPath, type PathFrame, type Quat } from './path.ts';
import { particleCount, spawnTime } from './schedule.ts';

export interface ParticleBuffers {
  count: number;
  /** 1 per particle: spawn time (scene seconds). */
  spawn: Float32Array;
  /** 1: lifetime, seconds. */
  life: Float32Array;
  /** 3: world position at spawn. */
  origin: Float32Array;
  /** 3: world initial velocity, m/s. */
  velocity: Float32Array;
  /** 2: start and end size, meters. */
  size: Float32Array;
  /** 2: initial angle (rad) and angular speed (rad/s). */
  spin: Float32Array;
  /** 2: palette pick (0 = first palette of the pair, 1 = second) and atlas variant (0–3). */
  look: Float32Array;
  /** 3: turbulence phases (rad). */
  phase: Float32Array;
}

/** Hash channels (stable: changing one changes every saved cloud's look). */
const CH = { life: 1, dirU: 2, dirV: 3, speed: 4, size: 5, angle: 6, spin: 7, pick: 8, variant: 9, px: 10, py: 11, pz: 12, ox: 13, oy: 14, oz: 15 } as const;

export function rotateByQuat(v: Vec3, q: Quat, out: Vec3 = [0, 0, 0]): Vec3 {
  const [x, y, z] = v;
  const [qx, qy, qz, qw] = q;
  // t = 2 * cross(q.xyz, v); v' = v + w * t + cross(q.xyz, t)
  const tx = 2 * (qy * z - qz * y);
  const ty = 2 * (qz * x - qx * z);
  const tz = 2 * (qx * y - qy * x);
  out[0] = x + qw * tx + (qy * tz - qz * ty);
  out[1] = y + qw * ty + (qz * tx - qx * tz);
  out[2] = z + qw * tz + (qx * ty - qy * tx);
  return out;
}

/** A unit direction inside a cone of half-angle `coneDeg` around `axis` (unit), from two uniforms. */
export function coneDirection(axis: Vec3, coneDeg: number, u: number, v: number, out: Vec3 = [0, 0, 0]): Vec3 {
  const cosMax = Math.cos((Math.min(180, Math.max(0, coneDeg)) * Math.PI) / 180);
  const cosT = 1 - u * (1 - cosMax);
  const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
  const phi = 2 * Math.PI * v;
  // Orthonormal basis around the axis.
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
  out[0] = ax * cosT + bx * a + cx * b;
  out[1] = ay * cosT + by * a + cy * b;
  out[2] = az * cosT + bz * a + cz * b;
  return out;
}

function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** Allocates (or reuses, when big enough) the attribute arrays for `count` particles. */
export function allocBuffers(count: number, reuse?: ParticleBuffers): ParticleBuffers {
  if (reuse && reuse.spawn.length >= count) return { ...reuse, count };
  return {
    count, spawn: new Float32Array(count), life: new Float32Array(count), origin: new Float32Array(count * 3),
    velocity: new Float32Array(count * 3), size: new Float32Array(count * 2), spin: new Float32Array(count * 2),
    look: new Float32Array(count * 2), phase: new Float32Array(count * 3),
  };
}

const frame = createFrame();
const dir: Vec3 = [0, 0, 0];
const world: Vec3 = [0, 0, 0];

/** Per-particle constants for an emitter and its path (same spec + same path = the same buffers). */
export function buildParticleBuffers(spec: EmitterSpec, path: EmitterPath, reuse?: ParticleBuffers): ParticleBuffers {
  const { params: p, mode, start, seed } = spec;
  const s = Math.max(0.01, spec.sizeScale);
  const count = particleCount(p, mode);
  const out = allocBuffers(count, reuse);
  const axis = normalize(p.direction);
  for (let i = 0; i < count; i++) {
    const ts = spawnTime(mode, start, seed, i);
    path(ts, frame);
    out.spawn[i] = ts;
    out.life[i] = p.lifetimeMin + (p.lifetimeMax - p.lifetimeMin) * hash01(seed, i, CH.life);
    coneDirection(axis, p.cone, hash01(seed, i, CH.dirU), hash01(seed, i, CH.dirV), dir);
    rotateByQuat(dir, frame.quaternion, world);
    const speed = Math.max(0, p.speed * s * (1 + p.speedJitter * hashSigned(seed, i, CH.speed)));
    out.velocity[i * 3] = world[0] * speed;
    out.velocity[i * 3 + 1] = world[1] * speed;
    out.velocity[i * 3 + 2] = world[2] * speed;
    // Origin: inside a sphere of radius `spread` (cube root for a uniform volume).
    const r = p.spread * s * Math.cbrt(hash01(seed, i, CH.ox));
    const o = coneDirection([0, 1, 0], 180, hash01(seed, i, CH.oy), hash01(seed, i, CH.oz), dir);
    out.origin[i * 3] = frame.position[0] + o[0] * r;
    out.origin[i * 3 + 1] = frame.position[1] + o[1] * r;
    out.origin[i * 3 + 2] = frame.position[2] + o[2] * r;
    const jitter = 1 + p.sizeJitter * hashSigned(seed, i, CH.size) * 0.5;
    out.size[i * 2] = p.sizeStart * s * jitter;
    out.size[i * 2 + 1] = p.sizeEnd * s * jitter;
    out.spin[i * 2] = hash01(seed, i, CH.angle) * Math.PI * 2;
    out.spin[i * 2 + 1] = p.spin * hashSigned(seed, i, CH.spin);
    out.look[i * 2] = hash01(seed, i, CH.pick) < 0.5 ? 0 : 1;
    out.look[i * 2 + 1] = Math.floor(hash01(seed, i, CH.variant) * 4);
    out.phase[i * 3] = hash01(seed, i, CH.px) * Math.PI * 2;
    out.phase[i * 3 + 1] = hash01(seed, i, CH.py) * Math.PI * 2;
    out.phase[i * 3 + 2] = hash01(seed, i, CH.pz) * Math.PI * 2;
  }
  return out;
}

/**
 * Turbulence displacement at age `a` (SPEC §22.1): seeded layered sines whose amplitude grows with age (wobbly gas,
 * not a fluid simulation). Mirrors `turbulence()` in shaders.ts.
 */
export function turbulence(phase: Vec3, origin: Vec3, a: number, amount: number, freq: number, out: Vec3 = [0, 0, 0]): Vec3 {
  const amp = (amount * a ** 0.75) / 1.5;
  const w = 2 * Math.PI * freq * a;
  const [px, py, pz] = phase;
  out[0] = amp * (Math.sin(w + px) + 0.5 * Math.sin(2.13 * w + py * 1.7 + origin[1] * 1.3));
  out[1] = amp * (Math.sin(0.87 * w + py) + 0.5 * Math.sin(1.91 * w + pz * 1.3 + origin[2] * 1.1));
  out[2] = amp * (Math.sin(1.07 * w + pz) + 0.5 * Math.sin(2.37 * w + px * 1.9 + origin[0] * 1.2));
  return out;
}

/** Drag-damped travel distance factor: (1 − e^(−k·a)) / k, or a without drag. */
export function dragTravel(k: number, a: number): number {
  return k > 1e-4 ? (1 - Math.exp(-k * a)) / k : a;
}

export interface ParticleState {
  alive: boolean;
  position: Vec3;
  size: number;
  rotation: number;
  opacity: number;
  /** Linear RGB before the tint. */
  color: Vec3;
}

export const createState = (): ParticleState => ({ alive: false, position: [0, 0, 0], size: 0, rotation: 0, opacity: 0, color: [0, 0, 0] });

const tmpPhase: Vec3 = [0, 0, 0];
const tmpOrigin: Vec3 = [0, 0, 0];
const tmpTurb: Vec3 = [0, 0, 0];

/** Particle `i` at scene time t (the CPU mirror of the vertex and fragment shaders, before soft depth fading). */
export function particleAt(b: ParticleBuffers, i: number, params: EmitterParams, t: number, out: ParticleState = createState(), floor?: number): ParticleState {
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
  const travel = dragTravel(params.drag, a);
  for (let k = 0; k < 3; k++) {
    tmpOrigin[k] = b.origin[i * 3 + k] ?? 0;
    tmpPhase[k] = b.phase[i * 3 + k] ?? 0;
  }
  turbulence(tmpPhase, tmpOrigin, a, params.turbulence, params.turbulenceFreq, tmpTurb);
  for (let k = 0; k < 3; k++) out.position[k] = (tmpOrigin[k] ?? 0) + (b.velocity[i * 3 + k] ?? 0) * travel + (tmpTurb[k] ?? 0);
  out.position[1] -= 0.5 * params.gravity * a * a;
  out.size = sizeAt(u, b.size[i * 2] ?? 0, b.size[i * 2 + 1] ?? 0);
  if (floor !== undefined) floorClamp(out.position, tmpOrigin, floor, out.size, b.phase[i * 3 + 1] ?? 0);
  out.rotation = (b.spin[i * 2] ?? 0) + (b.spin[i * 2 + 1] ?? 0) * a;
  out.opacity = opacityAt(u, params.opacity, params.fadeIn, params.fadeOut);
  const pair = palettePair(params.palette);
  paletteColor((b.look[i * 2] ?? 0) < 0.5 ? pair[0] : pair[1], u, out.color);
  return out;
}

/** Number of particles alive at t (exact, by scanning; for tests and the HUD). */
export function countAlive(b: ParticleBuffers, t: number): number {
  let n = 0;
  for (let i = 0; i < b.count; i++) {
    const a = t - (b.spawn[i] ?? 0);
    if (a >= 0 && a < (b.life[i] ?? 0)) n++;
  }
  return n;
}

export type { EmitterSpec, PathFrame };
