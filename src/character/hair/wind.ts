// Scene wind for hair (HAIR1, SPEC §42). Wind comes from emitters: the Wind effect (an open window, a fan, the
// beach: strength = its speed, gustiness = its turbulence, gust speed = its turbulence speed, reach = its spread with
// 0 = the whole scene, all keyframeable like any emitter param), room fog (a faint drift along its direction) and hand
// placed spray/air-freshener emitters (a local jet while they emit). The wind at a point is a deterministic function of
// the scene time (sums of seeded smooth noise), so scrubbing and rendering sway the hair the same way. Pure.
import { noise1 } from './moves.ts';
import { add, dot, length, normalize, scale, smoothstep, sub, type Vec3 } from './vec.ts';

export interface WindSource {
  /** Unit direction the air moves (world). */
  direction: Vec3;
  /** Strength (1 = a breeze, 3 = a strong fan). */
  strength: number;
  /** 0 = steady … 1 = very gusty. */
  gustiness: number;
  /** Gust speed (Hz). */
  gustSpeed: number;
  /** World position and reach (m); reach 0 = everywhere (a scene wind). */
  position: Vec3;
  reach: number;
  /** Jets blow only inside a cone (cos of the half angle); absent = everywhere within the reach. */
  coneCos?: number;
  seed: number;
}

/** What the wind emitter needs from an emitter entity (its params at the playhead and its world frame). */
export interface WindEmitterInput {
  effect: string;
  presetId: string;
  speed: number;
  turbulence: number;
  turbulenceFreq: number;
  spread: number;
  cone: number;
  /** Emission axis already turned into world. */
  direction: Vec3;
  position: Vec3;
  seed: number;
  /** Whether a spray/mist emitter is emitting now (others ignore it). */
  emitting: boolean;
  visible: boolean;
}

const JET_PRESETS = new Set(['fresh-mist', 'spray-jet']);

/** The wind an emitter carries now, or null. */
export function windFromEmitter(e: WindEmitterInput): WindSource | null {
  if (!e.visible) return null;
  const direction = normalize(e.direction, [0, 0, 1]);
  if (e.effect === 'wind') {
    if (e.speed <= 0) return null;
    return {
      direction, strength: e.speed, gustiness: Math.min(1, Math.max(0, e.turbulence)), gustSpeed: Math.max(0.02, e.turbulenceFreq),
      position: e.position, reach: Math.max(0, e.spread), seed: e.seed,
    };
  }
  if (e.effect === 'fog') {
    // Fog drifts: a faint, slow breeze through the room it fills.
    return { direction, strength: 0.25 + e.speed, gustiness: 0.5, gustSpeed: 0.2, position: e.position, reach: e.spread + 1.5, seed: e.seed };
  }
  if (JET_PRESETS.has(e.presetId) && e.emitting) {
    return {
      direction, strength: 0.5 * e.speed, gustiness: 0.3, gustSpeed: 1.5, position: e.position, reach: 1.6,
      coneCos: Math.cos((Math.max(15, Math.min(60, e.cone * 2)) * Math.PI) / 180), seed: e.seed,
    };
  }
  return null;
}

/** Gust factor of a source at time t (≥ 0, mean 1): slow swells plus quicker flurries, by its gustiness. */
export function gustFactor(source: Pick<WindSource, 'gustiness' | 'gustSpeed' | 'seed'>, t: number, phase = 0): number {
  const x = (t + phase) * source.gustSpeed;
  const n = 0.65 * noise1(x + source.seed * 13.7) + 0.35 * noise1(x * 2.7 + source.seed * 5.1 + 17);
  return Math.max(0, 1 + source.gustiness * n);
}

/**
 * Wind (world, strength units) at point p and scene time t. `phase` offsets the gust noise per chain, so strands do
 * not move in lock step.
 */
export function windAt(sources: readonly WindSource[], p: Vec3, t: number, phase = 0): Vec3 {
  let out: Vec3 = [0, 0, 0];
  for (const s of sources) {
    let k = s.strength * gustFactor(s, t, phase);
    if (s.reach > 0) {
      const rel = sub(p, s.position);
      const d = length(rel);
      k *= 1 - smoothstep(s.reach * 0.6, s.reach, d);
      if (s.coneCos !== undefined && d > 1e-4) k *= smoothstep(s.coneCos - 0.15, s.coneCos + 0.05, dot(scale(rel, 1 / d), s.direction));
    }
    if (k > 0) out = add(out, scale(s.direction, k));
  }
  return out;
}

/** Flutter: a quick small sway across the wind, growing with its strength (head-frame free; world). */
export function windFlutter(wind: Vec3, t: number, phase: number): Vec3 {
  const w = length(wind);
  if (w < 1e-4) return [0, 0, 0];
  const across = normalize([-wind[2], 0, wind[0]], [1, 0, 0]);
  const f = 0.25 * w * noise1((t + phase) * 3.1 + 7.7);
  return add(scale(across, f), [0, 0.08 * w * noise1((t + phase) * 2.3 + 1.3), 0]);
}
