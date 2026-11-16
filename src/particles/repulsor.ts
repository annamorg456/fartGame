// Repulsors (SPEC §22.5, P4 air freshener): an emitter can carry a repulsor { radius, strength(t) } that pushes the
// particles of the other active emitters away from it with a smooth falloff ("the clouds fight"). The push is a
// closed-form function of the particle's analytic position and the repulsor at the same scene time, so it stays
// deterministic: any frame, any scrub order. `repulse` is the CPU mirror of the shader's `ssRepulse` (keep in sync).
import type { Vec3 } from './params.ts';

export interface Repulsor {
  center: Vec3;
  /** Meters. */
  radius: number;
  /** 0–1 at the current time. */
  strength: number;
}

/** The shader evaluates at most this many repulsors (the strongest win). */
export const MAX_REPULSORS = 4;
/** Seconds the push takes to build up after the spray starts, and to fade once it stops. */
export const REPULSOR_RISE = 0.4;
export const REPULSOR_FADE = 3;
/** Radius while spraying grows from START to END over the spray; the center sits AHEAD meters along the jet. */
export const REPULSOR_RADIUS: readonly [number, number] = [0.35, 1.4];
export const REPULSOR_AHEAD = 0.7;

const smooth = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/** Pushed distance of a particle at distance d from a repulsor: d + s·R·(1 − d/R)², unchanged outside R. */
export function pushedDistance(d: number, radius: number, strength: number): number {
  if (radius <= 0 || d >= radius) return d;
  const x = d / radius;
  return d + strength * radius * (1 - x) * (1 - x);
}

/** A particle position pushed by every repulsor (in order). Writes into `out` (may be `p`). */
export function repulse(p: Vec3, repulsors: readonly Repulsor[], out: Vec3 = [0, 0, 0]): Vec3 {
  let x = p[0];
  let y = p[1];
  let z = p[2];
  for (const r of repulsors.slice(0, MAX_REPULSORS)) {
    if (r.strength <= 0 || r.radius <= 0) continue;
    let dx = x - r.center[0];
    let dy = y - r.center[1];
    let dz = z - r.center[2];
    const d = Math.hypot(dx, dy, dz);
    if (d >= r.radius) continue;
    if (d < 1e-5) {
      dx = 0; dy = 1; dz = 0;
    } else {
      dx /= d; dy /= d; dz /= d;
    }
    const nd = pushedDistance(d, r.radius, r.strength);
    x = r.center[0] + dx * nd;
    y = r.center[1] + dy * nd;
    z = r.center[2] + dz * nd;
  }
  out[0] = x; out[1] = y; out[2] = z;
  return out;
}

/** The push envelope of a spray that starts at `start` and lasts `duration`: rise, hold, fade. */
export function sprayStrength(t: number, start: number, duration: number): number {
  if (t < start) return 0;
  const rise = smooth((t - start) / REPULSOR_RISE);
  const end = start + duration;
  return t <= end ? rise : rise * (1 - smooth((t - end) / REPULSOR_FADE));
}

/** The air freshener's repulsor at t: ahead of the nozzle along the jet, growing while it sprays. Null when inactive. */
export function sprayRepulsor(nozzle: Vec3, direction: Vec3, t: number, start: number, duration: number): Repulsor | null {
  const strength = sprayStrength(t, start, duration);
  if (strength <= 1e-4) return null;
  const len = Math.hypot(direction[0], direction[1], direction[2]) || 1;
  const grow = smooth((t - start) / Math.max(0.05, duration));
  const radius = REPULSOR_RADIUS[0] + (REPULSOR_RADIUS[1] - REPULSOR_RADIUS[0]) * grow;
  const ahead = REPULSOR_AHEAD * (0.5 + 0.5 * grow);
  return {
    center: [nozzle[0] + (direction[0] / len) * ahead, nozzle[1] + (direction[1] / len) * ahead, nozzle[2] + (direction[2] / len) * ahead],
    radius, strength,
  };
}

/** GLSL: the shared repulsor uniforms and `ssRepulse` (mirror of `repulse`). `uRepulse` 0 = immune (the freshener's own mist). */
export const REPULSOR_GLSL = /* glsl */ `
  uniform vec4 uRepulsors[${MAX_REPULSORS}];
  uniform float uRepulsorStrength[${MAX_REPULSORS}];
  uniform float uRepulse;
  vec3 ssRepulse(vec3 p) {
    if (uRepulse < 0.5) return p;
    for (int i = 0; i < ${MAX_REPULSORS}; i++) {
      float s = uRepulsorStrength[i];
      float r = uRepulsors[i].w;
      if (s <= 0.0 || r <= 0.0) continue;
      vec3 v = p - uRepulsors[i].xyz;
      float d = length(v);
      if (d >= r) continue;
      vec3 dir = d < 1e-5 ? vec3(0.0, 1.0, 0.0) : v / d;
      float x = d / r;
      p = uRepulsors[i].xyz + dir * (d + s * r * (1.0 - x) * (1.0 - x));
    }
    return p;
  }
`;
