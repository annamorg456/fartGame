// Fart gusts on hair (HAIR1, SPEC §42): a fart event near another character's head (within about 1 m, blowing toward
// it) blows that character's hair away from the source with a short gust shaped by the event's size and strength, then
// the hair settles (the release rings out a little). The farting character's own long hair only gets a nudge when the
// event points up. On by default, off per event (`SceneEvent.hairGust === false`). Strength per preset until P6's
// fart shape brings its own (size = the event's size scale). Pure: a function of the scene time.
import { clamp01, dot, length, lerp, normalize, scale, smoothstep, sub, type Vec3 } from './vec.ts';

export interface GustInput {
  /** Event time (s). */
  t: number;
  /** Where the gas leaves (world) and the unit direction it blows (world). */
  source: Vec3;
  direction: Vec3;
  /** Size (0.25–4, the event's size scale) and strength (× the preset's push). */
  size: number;
  strength: number;
}

/** Push of each character event preset (stink lines are a smell, not a gust). */
export const PRESET_GUST: Readonly<Record<string, number>> = {
  'fart-puff': 1, 'big-cloud': 1.8, 'silent-deadly': 0.3, trail: 0.5, 'stink-lines': 0,
};

/** Reach (m) at size 1, and how fast the gust travels (m/s). */
export const GUST_REACH = 1;
export const GUST_SPEED = 3;
/** The cone a gust blows in: full inside 30° of its direction, none beyond 80°. */
const CONE: readonly [number, number] = [Math.cos((80 * Math.PI) / 180), Math.cos((30 * Math.PI) / 180)];

export const gustReach = (size: number): number => GUST_REACH * Math.sqrt(0.6 + 0.4 * Math.max(0.25, size));

/**
 * Envelope (0 before, peak 1) of a gust `tau` seconds after it reached the head: a quick attack, a hold that grows with
 * the size, then a release that overshoots a little and settles (the hair swings back).
 */
export function gustEnvelope(tau: number, size: number): number {
  if (!(tau > 0)) return 0;
  const attack = 0.08;
  const hold = 0.12 + 0.2 * Math.max(0.25, Math.min(4, size));
  if (tau < attack) return smoothstep(0, attack, tau);
  if (tau < attack + hold) return 1;
  const r = tau - attack - hold;
  if (r > 1.6) return 0;
  return Math.exp(-4.5 * r) * Math.cos(2 * Math.PI * 1.4 * r) * (1 - smoothstep(1.2, 1.6, r));
}

/** Gust (world vector, about 0–2) at another character's head at scene time t. */
export function gustAt(g: GustInput, head: Vec3, t: number): Vec3 {
  if (g.strength <= 0) return [0, 0, 0];
  const rel = sub(head, g.source);
  const r = length(rel);
  const reach = gustReach(g.size);
  if (r >= reach || r < 1e-4) return [0, 0, 0];
  const toHead = scale(rel, 1 / r);
  const cone = smoothstep(CONE[0], CONE[1], dot(normalize(g.direction), toHead));
  if (cone <= 0) return [0, 0, 0];
  const env = gustEnvelope(t - g.t - r / GUST_SPEED, g.size);
  if (env === 0) return [0, 0, 0];
  const amp = g.strength * Math.sqrt(Math.max(0.25, g.size)) * Math.pow(1 - r / reach, 1.5) * cone * env;
  return scale(normalize(lerp(toHead, normalize(g.direction), 0.4)), amp);
}

/** The farting character's own hair: an upward nudge only when the event points up (direction · up > 0.5). */
export function selfGust(g: GustInput, t: number): Vec3 {
  const up = normalize(g.direction)[1];
  if (up <= 0.5 || g.strength <= 0) return [0, 0, 0];
  const env = gustEnvelope(t - g.t, g.size);
  return [0, 0.35 * g.strength * Math.sqrt(Math.max(0.25, g.size)) * clamp01((up - 0.5) / 0.5) * env, 0];
}

/** Events older than this cannot gust any more (s): the longest hold plus the release. */
export const GUST_WINDOW = 0.08 + 0.12 + 0.2 * 4 + 1.6 + GUST_REACH * 1.5 / GUST_SPEED;
