// Camera shake (SPEC §25.3): seeded multi-octave noise on rotation plus a little position. A pure function of the
// shake settings and scene time, so scrubbing back and forth (and the offline renderer) see the identical shake.
// `impact` is a closed-form decaying burst from its trigger time.
import type { Vec3 } from '../document/types.ts';
import type { CameraImpact, CameraShake } from './model.ts';

export interface ShakeOffset {
  /** Local rotation in degrees: pitch (X), yaw (Y), roll (Z). */
  rotationDeg: Vec3;
  /** Local position offset in meters (camera space). */
  position: Vec3;
}

const ZERO: ShakeOffset = { rotationDeg: [0, 0, 0], position: [0, 0, 0] };
/** Meters of position shake per degree of rotation amplitude. */
const POSITION_PER_DEG = 0.004;
/** Impact envelope: e^(-t / IMPACT_DECAY_S); silent after IMPACT_LENGTH_S. */
const IMPACT_DECAY_S = 0.18;
const IMPACT_LENGTH_S = 1.5;
const OCTAVES = 3;

/** Integer hash of (seed, channel, lattice index) to [-1, 1]. Uses 32-bit integer math only (bit-exact everywhere). */
function hash(seed: number, channel: number, i: number): number {
  let h = Math.imul(seed | 0, 0x27d4eb2d) ^ Math.imul(channel + 1, 0x165667b1) ^ Math.imul(i | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return ((h >>> 0) / 0xffffffff) * 2 - 1;
}

/** 1D gradient (Perlin) noise, about [-1, 1], 0 at lattice points, smooth (quintic fade). */
export function gradientNoise(seed: number, channel: number, x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const a = hash(seed, channel, i) * f;
  const b = hash(seed, channel, i + 1) * (f - 1);
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  return 2 * (a + (b - a) * u);
}

/** Multi-octave noise (each octave doubles the frequency and halves the amplitude), normalized to about [-1, 1]. */
export function fbm(seed: number, channel: number, x: number, octaves = OCTAVES): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let freq = 1;
  for (let o = 0; o < octaves; o++) {
    sum += amp * gradientNoise(seed + o * 1013, channel, x * freq + o * 17.31);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

/** The shake offset at scene time `t` (seconds). Zero when disabled. */
export function shakeAt(shake: CameraShake, t: number): ShakeOffset {
  const amplitude = Math.max(shake.amplitude, 0);
  if (!shake.enabled || amplitude === 0 || !Number.isFinite(t)) return ZERO;
  if (shake.type === 'impact') return impactAt(shake, t, amplitude);
  const x = t * Math.max(shake.frequency, 0);
  const seed = shake.seed;
  // Handheld: pitch and yaw wander most, roll a little; the position sways with them.
  const rotationDeg: Vec3 = [amplitude * fbm(seed, 0, x), amplitude * fbm(seed, 1, x), 0.4 * amplitude * fbm(seed, 2, x)];
  const p = amplitude * POSITION_PER_DEG;
  const position: Vec3 = [p * fbm(seed, 3, x * 0.7), p * fbm(seed, 4, x * 0.7), 0.5 * p * fbm(seed, 5, x * 0.7)];
  return { rotationDeg, position };
}

function impactAt(shake: Pick<CameraShake, 'triggerAt' | 'frequency' | 'seed'>, t: number, amplitude: number): ShakeOffset {
  const local = t - (shake.triggerAt ?? 0);
  if (local < 0 || local > IMPACT_LENGTH_S) return ZERO;
  const envelope = Math.exp(-local / IMPACT_DECAY_S) * Math.min(1, local / 0.012);
  const x = local * Math.max(shake.frequency, 0);
  const a = amplitude * envelope;
  // A single octave keeps the burst punchy; position kicks harder than handheld sway.
  const rotationDeg: Vec3 = [a * gradientNoise(shake.seed, 0, x), a * gradientNoise(shake.seed, 1, x), 0.6 * a * gradientNoise(shake.seed, 2, x)];
  const p = a * POSITION_PER_DEG * 2;
  const position: Vec3 = [p * gradientNoise(shake.seed, 3, x), p * gradientNoise(shake.seed, 4, x), 0];
  return { rotationDeg, position };
}

/** C2: one impact burst (§25.3) triggered at `triggerAt` (its own time, or the time of the event it is bound to). */
export function impactBurstAt(impact: Pick<CameraImpact, 'amplitude' | 'frequency' | 'seed'>, triggerAt: number, t: number): ShakeOffset {
  const amplitude = Math.max(impact.amplitude, 0);
  if (amplitude === 0 || !Number.isFinite(t) || !Number.isFinite(triggerAt)) return ZERO;
  return impactAt({ triggerAt, frequency: impact.frequency, seed: impact.seed }, t, amplitude);
}

/** Scene time an impact fires: its bound event's time when that event exists, else its own `t`. */
export function impactTime(impact: CameraImpact, eventTime?: (eventId: string) => number | null): number {
  const bound = impact.eventId && eventTime ? eventTime(impact.eventId) : null;
  return bound ?? impact.t;
}

/** The camera's own shake plus every impact burst, summed. */
export function totalShakeAt(shake: CameraShake, impacts: readonly CameraImpact[] | undefined, t: number,
  eventTime?: (eventId: string) => number | null): ShakeOffset {
  const own = shakeAt(shake, t);
  if (!impacts?.length) return own;
  const rotationDeg: Vec3 = [...own.rotationDeg];
  const position: Vec3 = [...own.position];
  for (const impact of impacts) {
    const burst = impactBurstAt(impact, impactTime(impact, eventTime), t);
    if (burst === ZERO) continue;
    for (let i = 0; i < 3; i++) {
      rotationDeg[i] = rotationDeg[i]! + burst.rotationDeg[i]!;
      position[i] = position[i]! + burst.position[i]!;
    }
  }
  return { rotationDeg, position };
}
