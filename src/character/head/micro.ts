// QR5 (SPEC §43.5): micro-expressions. While idle or listening, the brows and the mouth corners never sit perfectly
// still: two-octave seeded noise drifts them a few percent, and now and then (seeded windows) a small event plays: a
// brief brow flash, a one-sided corner twitch, a lip press or a slight smile. Listening (another character talks)
// makes them a little livelier; strong expressions and the character's own speech duck them. Driven by QR4's life
// layer (its Liveliness sets the amplitude and how often events come). Stateless in (seed, t). Pure.
import { hash3, noise2 } from '../../animation/life/noise.ts';
import { addUnits, pair, type UnitWeights } from './units.ts';

export interface MicroContext {
  /** QR4 Liveliness (0 calm – 1 fidgety). */
  liveliness: number;
  /** Another character talks (0–1). */
  listening: number;
  /** How much the micro motion gives way (strong expressions, own speech): 0 none – 1 all. */
  duck: number;
}

interface MicroEvent {
  units: UnitWeights;
  /** Seconds. */
  length: number;
}

const EVENTS: readonly MicroEvent[] = [
  { units: { browInnerUp: 0.16, browOuterUpLeft: 0.12, browOuterUpRight: 0.12 }, length: 0.55 },
  { units: { mouthSmileLeft: 0.14, mouthDimpleLeft: 0.1 }, length: 0.7 },
  { units: { mouthSmileRight: 0.14, mouthDimpleRight: 0.1 }, length: 0.7 },
  { units: { ...pair('mouthPress', 0.18), mouthRollLower: 0.06 }, length: 0.9 },
  { units: { ...pair('mouthSmile', 0.1), ...pair('cheekSquint', 0.06) }, length: 1.2 },
  { units: { ...pair('browDown', 0.12), ...pair('eyeSquint', 0.06) }, length: 0.8 },
];

/** A raised-cosine bump over [0, length]. */
function bump(dt: number, length: number): number {
  if (dt <= 0 || dt >= length) return 0;
  return 0.5 - 0.5 * Math.cos((2 * Math.PI * dt) / length);
}

/** Seconds per event window: 9 s calm → 4 s fidgety (listening shortens it by a third). */
export function microWindow(liveliness: number, listening: number): number {
  const l = Math.min(1, Math.max(0, liveliness));
  return (9 - 5 * l) * (1 - 0.33 * Math.min(1, Math.max(0, listening)));
}

/** The micro-expression units at t. */
export function microAt(seed: number, t: number, ctx: MicroContext): UnitWeights {
  const out: UnitWeights = {};
  const gain = (1 - Math.min(1, Math.max(0, ctx.duck))) * (0.6 + 0.8 * Math.min(1, Math.max(0, ctx.liveliness))) * (1 + 0.5 * ctx.listening);
  if (gain <= 1e-3) return out;
  // Drift: brows and corners wander a few percent (periods 2.6–4.1 s).
  const brow = noise2(seed, 901, t, 3.4);
  const browSide = noise2(seed, 902, t, 4.1);
  const corner = noise2(seed, 903, t, 2.6);
  const cornerSide = noise2(seed, 904, t, 3.7);
  addUnits(out, {
    browInnerUp: Math.max(0, brow) * 0.07,
    browOuterUpLeft: Math.max(0, brow + browSide * 0.5) * 0.05,
    browOuterUpRight: Math.max(0, brow - browSide * 0.5) * 0.05,
    browDownLeft: Math.max(0, -brow) * 0.05,
    browDownRight: Math.max(0, -brow) * 0.05,
    mouthSmileLeft: Math.max(0, corner + cornerSide * 0.6) * 0.05,
    mouthSmileRight: Math.max(0, corner - cornerSide * 0.6) * 0.05,
    mouthPressLeft: Math.max(0, -corner) * 0.05,
    mouthPressRight: Math.max(0, -corner) * 0.05,
  }, gain);
  // Events: one candidate per window (the previous window is read too, an event may run across the boundary).
  const window = microWindow(ctx.liveliness, ctx.listening);
  const w = Math.floor(t / window);
  for (const k of [w - 1, w]) {
    if (k < 0) continue;
    if (hash3(seed, 905, k) > 0.7 + 0.25 * ctx.listening) continue;
    const event = EVENTS[Math.floor(hash3(seed, 906, k) * EVENTS.length)]!;
    const at = k * window + hash3(seed, 907, k) * Math.max(0, window - event.length);
    const b = bump(t - at, event.length);
    if (b > 0) addUnits(out, event.units, b * gain * (0.7 + 0.6 * hash3(seed, 908, k)));
  }
  return out;
}
