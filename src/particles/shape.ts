// Fart shape (P6, SPEC §22.6): a few plain controls on every fart, each relative to the preset (the preset value at the
// neutral point), mapped onto the emitter params by one pure function, `shapeParams`, used by the viewport, the
// offline renderer, the event window, the linked sound and BL3. Neutral values return the preset unchanged, so older
// documents render the same. `overrides` (Advanced) replace single preset params first; the shape applies on top.
import type { SceneEvent } from '../animation/timeline/model.ts';
import { DEFAULT_SPUTTER_RATE, type IntensityCurve, INTENSITY_CURVES, SPUTTER_RATE_RANGE } from './envelope.ts';
import { hashSigned } from './hash.ts';
import { capCloud } from './volumeCap.ts';
import {
  clampParam, type EmissionMode, type EmitterParams, MAX_PER_EMITTER, NUMERIC_PARAM_KEYS, type NumericParamKey, type Vec3,
} from './params.ts';

export interface FartShape {
  /** ×: how big the cloud gets (sizes, spread and speed). Stored on the event as `sizeScale`. */
  size?: number;
  /** ×: how hard it comes out (push speed, distance and amount); 0 = it just oozes out. */
  strength?: number;
  /** ×: a time scale of the motion (moves, billows and fades faster). */
  speed?: number;
  /** Seconds it keeps coming out (absent = the preset's; a burst becomes a timed emission). */
  duration?: number;
  /** Intensity over the duration (absent = steady). */
  curve?: IntensityCurve;
  /** Sputter pulses per second. */
  sputterRate?: number;
  /** Degrees in the character root's space, added to the preset's axis: turn (+ = to the character's left) and tilt (+ = up). */
  yaw?: number;
  pitch?: number;
  /** ×: the cone (narrow jet < 1 < wide spray). */
  focus?: number;
  /** ×: how long the cloud hangs (longer life, less drag and rise). */
  linger?: number;
  /** −1 (heavy, sinks and spreads on the floor) … +1 (light, rises); absent = the preset's gravity. */
  rise?: number;
  /** ×: opacity and amount. */
  density?: number;
  /** Follow-up #42: × the brightness of the (self-lit) cloud: dimmer below 1, glowing above. */
  intensity?: number;
  /** Follow-up #42: × the opacity of the puffs alone (Density also adds gas). */
  opacity?: number;
  /** ×: turbulence. */
  billow?: number;
  /** A custom start/end color pair (hex sRGB) instead of the palette. */
  colors?: [string, string];
}

export type ShapeNumberKey = Exclude<keyof FartShape, 'curve' | 'colors'>;
/** Advanced: single preset params replaced on one fart (P1 ranges). */
export type ParamOverrides = Partial<Record<NumericParamKey, number>>;

export interface ShapeDef {
  key: ShapeNumberKey;
  label: string;
  min: number;
  max: number;
  step: number;
  /** The value that changes nothing (absent = "the preset's"). */
  neutral?: number;
  unit: string;
  title: string;
}

export const SHAPE_DEFS: readonly ShapeDef[] = [
  { key: 'size', label: 'Size', min: 0.25, max: 4, step: 0.05, neutral: 1, unit: '×', title: 'How big the cloud gets' },
  { key: 'strength', label: 'Strength', min: 0, max: 3, step: 0.05, neutral: 1, unit: '×', title: 'How hard it comes out: push, distance and amount (0 = it just oozes out)' },
  { key: 'speed', label: 'Speed', min: 0.25, max: 3, step: 0.05, neutral: 1, unit: '×', title: 'How fast the cloud moves, billows and fades' },
  { key: 'duration', label: 'Duration', min: 0.05, max: 10, step: 0.05, unit: 's', title: 'How long it keeps coming out (empty = the preset\'s)' },
  { key: 'sputterRate', label: 'Pulses', min: SPUTTER_RATE_RANGE[0], max: SPUTTER_RATE_RANGE[1], step: 0.5, neutral: DEFAULT_SPUTTER_RATE, unit: 'Hz', title: 'Sputter pulses per second' },
  { key: 'yaw', label: 'Turn', min: -180, max: 180, step: 5, neutral: 0, unit: '°', title: 'Turns the direction around the body (+ = to the character\'s left); follows the character' },
  { key: 'pitch', label: 'Tilt', min: -180, max: 180, step: 5, neutral: 0, unit: '°', title: 'Tilts the direction up (+) or down (−)' },
  { key: 'focus', label: 'Focus', min: 0.1, max: 4, step: 0.05, neutral: 1, unit: '×', title: 'Narrow jet (low) ↔ wide spray (high): the cone' },
  { key: 'linger', label: 'Linger', min: 0.25, max: 4, step: 0.05, neutral: 1, unit: '×', title: 'How long the cloud hangs in the air after it is out' },
  { key: 'rise', label: 'Rise / sink', min: -1, max: 1, step: 0.05, unit: '', title: 'Light gas rises (+), heavy gas sinks and spreads along the floor (−); empty = the preset\'s' },
  { key: 'density', label: 'Density', min: 0, max: 3, step: 0.05, neutral: 1, unit: '×', title: 'Opacity and amount' },
  { key: 'intensity', label: 'Intensity', min: 0.2, max: 4, step: 0.05, neutral: 1, unit: '×', title: 'How bright and vivid the cloud is (it never depends on the room light; above 2 it glows)' },
  { key: 'opacity', label: 'Opacity', min: 0.1, max: 3, step: 0.05, neutral: 1, unit: '×', title: 'How see-through the cloud is (low = faint, high = thick and solid)' },
  { key: 'billow', label: 'Billow', min: 0, max: 4, step: 0.05, neutral: 1, unit: '×', title: 'Turbulence' },
];

export const shapeDef = (key: ShapeNumberKey): ShapeDef => SHAPE_DEFS.find((d) => d.key === key) as ShapeDef;

/** Rise ±1 sets gravity to ∓ this (m/s²). */
export const RISE_GRAVITY = 0.25;
/** A curve on a burst preset without a duration emits over this long. */
export const CURVE_DEFAULT_DURATION = 1;
/** The room floor (world Y): shaped puffs stay above it. */
export const ROOM_FLOOR_Y = 0;

const HEX = /^#[0-9a-f]{6}$/i;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** A clean shape: values in range, neutral values dropped (an empty object = neutral). */
export function sanitizeShape(raw: Partial<FartShape> | undefined | null): FartShape {
  const out: FartShape = {};
  if (!raw) return out;
  for (const def of SHAPE_DEFS) {
    const v = raw[def.key];
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    const c = clamp(v, def.min, def.max);
    if (def.neutral === undefined || c !== def.neutral) out[def.key] = c;
  }
  if (raw.curve && raw.curve !== 'steady' && (INTENSITY_CURVES as readonly string[]).includes(raw.curve)) out.curve = raw.curve;
  if (out.curve !== 'sputter') delete out.sputterRate;
  const colors = raw.colors;
  if (colors && HEX.test(colors[0]) && HEX.test(colors[1])) out.colors = [colors[0].toLowerCase(), colors[1].toLowerCase()];
  return out;
}

export const isNeutralShape = (shape: Partial<FartShape> | undefined | null): boolean => Object.keys(sanitizeShape(shape)).length === 0;

/** Clean overrides: known params in their P1 ranges. */
export function sanitizeOverrides(raw: Partial<Record<string, unknown>> | undefined | null): ParamOverrides {
  const out: ParamOverrides = {};
  if (!raw) return out;
  for (const key of NUMERIC_PARAM_KEYS) {
    const v = raw[key];
    if (typeof v === 'number' && Number.isFinite(v)) out[key] = clampParam(key, v);
  }
  return out;
}

/** An event's shape: its stored shape with the size from `sizeScale` (the P2 size slider migrates into it). */
export function eventShape(event: Pick<SceneEvent, 'sizeScale' | 'shape'>): FartShape {
  return sanitizeShape({ ...event.shape, size: event.sizeScale });
}

/** The part of a shape stored in `SceneEvent.shape` (the size lives in `sizeScale`); undefined when neutral. */
export function storedShape(shape: Partial<FartShape> | undefined | null): FartShape | undefined {
  const clean = sanitizeShape(shape);
  delete clean.size;
  return Object.keys(clean).length ? clean : undefined;
}

/** Yaw (0 = back, + = to the character's left, +X) and pitch (+ = up) of an axis, degrees. */
export function directionAngles(dir: Vec3): { yaw: number; pitch: number } {
  const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const pitch = (Math.asin(clamp(dir[1] / len, -1, 1)) * 180) / Math.PI;
  const flat = Math.hypot(dir[0], dir[2]);
  const yaw = flat < 1e-6 ? 0 : (Math.atan2(dir[0], -dir[2] + 0) * 180) / Math.PI;
  return { yaw, pitch };
}

/** The axis for yaw/pitch (degrees; pitch clamped to ±90). */
export function directionFromAngles(yaw: number, pitch: number): Vec3 {
  const y = (yaw * Math.PI) / 180;
  const p = (clamp(pitch, -90, 90) * Math.PI) / 180;
  return [Math.cos(p) * Math.sin(y), Math.sin(p), -Math.cos(p) * Math.cos(y)];
}

/** The relative yaw/pitch that points a preset's axis at an absolute direction (the Direction buttons). */
export function relativeDirection(base: Vec3, yaw: number, pitch: number): { yaw: number; pitch: number } {
  const b = directionAngles(base);
  const wrap = (a: number): number => ((((a + 180) % 360) + 360) % 360) - 180;
  return { yaw: wrap(yaw - b.yaw), pitch: clamp(pitch - b.pitch, -180, 180) };
}

export interface ShapedEmission {
  params: EmitterParams;
  mode: EmissionMode;
  /** The size (the engine's `sizeScale`). */
  sizeScale: number;
  colors?: readonly [string, string];
  /** Amount of gas relative to the preset (particles emitted ÷ the preset's), before the size. */
  amount: number;
  /** Follow-up #42: × the cloud's brightness (absent = 1). */
  intensity?: number;
}

/** Particles (or the amount, for stink lines and wind: 1) an emission spawns, uncapped. */
function amountOf(params: EmitterParams, mode: EmissionMode): number {
  if (params.effect === 'stinkLines' || params.effect === 'wind') return 1;
  return mode.type === 'burst' ? params.count : mode.rate * mode.duration;
}

/**
 * The params and mode of a shaped emission (SPEC §22.6): `overrides` first, then the shape. Neutral values return the
 * preset (with its overrides) unchanged. Amounts are capped by the §22.1 budget (extreme shapes thin out); QR12: a
 * cloud's volume (size × push × linger) by CLOUD_PUFF_CAP (volumeCap.ts) unless `capVolume` is false (a cloud held in a
 * box, under a blanket or drawn into a hose cannot fill the room).
 */
export function shapeParams(
  base: { params: EmitterParams; mode: EmissionMode }, overrides: ParamOverrides | undefined, rawShape: Partial<FartShape> | undefined,
  opts: { capVolume?: boolean } = {},
): ShapedEmission {
  const p: EmitterParams = { ...base.params, direction: [...base.params.direction] as Vec3 };
  for (const [key, value] of Object.entries(sanitizeOverrides(overrides)) as Array<[NumericParamKey, number]>) p[key] = value;
  if (p.lifetimeMin > p.lifetimeMax) p.lifetimeMin = p.lifetimeMax;
  let mode: EmissionMode = base.mode.type === 'burst' ? { type: 'burst' } : { ...base.mode };
  const shape = sanitizeShape(rawShape);
  // QR12: a cloud's size × push × linger is capped so one fart never fogs a whole room (volumeCap.ts).
  const cap = capCloud(p, shape);
  if (cap.capped && opts.capVolume !== false) {
    shape.size = cap.size;
    if (shape.strength !== undefined) shape.strength = cap.strength;
    if (shape.linger !== undefined) shape.linger = cap.linger;
  }
  const size = shape.size ?? 1;
  const before = amountOf(p, mode);
  const { size: _size, colors, intensity, ...rest } = shape;
  const look = { ...(colors ? { colors } : {}), ...(intensity !== undefined ? { intensity } : {}) };
  if (p.effect === 'wind' || Object.keys(rest).length === 0) return { params: p, mode, sizeScale: size, ...look, amount: 1 };
  const lines = p.effect === 'stinkLines';

  const strength = shape.strength ?? 1;
  const speed = shape.speed ?? 1;
  const linger = shape.linger ?? 1;
  const density = shape.density ?? 1;
  if (shape.rise !== undefined) p.gravity = -shape.rise * RISE_GRAVITY;
  // Strength: push speed (distance travelled follows), amount below.
  p.speed *= strength;
  // Speed: a time scale of the motion.
  if (speed !== 1) {
    p.speed *= speed;
    p.turbulenceFreq *= speed;
    p.drag *= speed;
    p.gravity *= speed * speed;
    p.lifetimeMin /= speed;
    p.lifetimeMax /= speed;
    p.spin *= speed;
    if (!lines) p.turbulence *= speed ** 0.75;
  }
  // Linger: longer life, less drag and rise.
  if (linger !== 1) {
    p.lifetimeMin *= linger;
    p.lifetimeMax *= linger;
    p.drag /= Math.sqrt(linger);
    p.gravity /= linger;
  }
  if (shape.billow !== undefined) p.turbulence *= shape.billow;
  if (shape.focus !== undefined) p.cone = Math.min(180, p.cone * shape.focus);
  if (shape.density !== undefined) p.opacity = Math.min(1, p.opacity * density);
  if (shape.opacity !== undefined) p.opacity = Math.min(1, p.opacity * shape.opacity);
  if (shape.yaw !== undefined || shape.pitch !== undefined) {
    const a = directionAngles(p.direction);
    p.direction = directionFromAngles(a.yaw + (shape.yaw ?? 0), a.pitch + (shape.pitch ?? 0));
  }

  // Amount and timing.
  const factor = lines ? 1 : (0.5 + 0.5 * strength) * (0.5 + 0.5 * density);
  const duration = shape.duration ?? (shape.curve && mode.type === 'burst' ? CURVE_DEFAULT_DURATION : undefined);
  if (lines) {
    if (duration !== undefined && mode.type === 'continuous') mode = { ...mode, duration };
  } else if (mode.type === 'burst') {
    const total = p.count * factor;
    if (duration !== undefined) mode = { type: 'continuous', rate: Math.max(1e-3, total / duration), duration };
    else p.count = Math.max(1, Math.min(MAX_PER_EMITTER, Math.round(total)));
  } else {
    // A continuous preset keeps its rate: a longer duration lets out more gas.
    mode = { type: 'continuous', rate: mode.rate * factor, duration: duration ?? mode.duration };
  }
  if (mode.type === 'continuous' && !lines) {
    mode.rate = Math.min(mode.rate, MAX_PER_EMITTER / mode.duration);
    if (shape.curve && shape.curve !== 'steady') mode.curve = { kind: shape.curve, rate: shape.sputterRate ?? DEFAULT_SPUTTER_RATE };
  }
  for (const key of NUMERIC_PARAM_KEYS) p[key] = clampParam(key, p[key]);
  if (p.lifetimeMin > p.lifetimeMax) p.lifetimeMin = p.lifetimeMax;
  const after = amountOf(p, mode);
  return { params: p, mode, sizeScale: size, ...look, amount: before > 0 ? after / before : 1 };
}

/** Effective amount of gas of a shaped fart (BL3's trapped amount and release size): size × the shaped amount. */
export function shapedAmount(shaped: Pick<ShapedEmission, 'sizeScale' | 'amount'>): number {
  return Math.max(0, shaped.sizeScale * shaped.amount);
}

/** Small seeded variation ranges of "Vary" (relative for × values, absolute degrees for directions). */
const VARY: ReadonlyArray<{ key: ShapeNumberKey; rel?: number; abs?: number }> = [
  { key: 'size', rel: 0.15 }, { key: 'strength', rel: 0.2 }, { key: 'speed', rel: 0.1 }, { key: 'linger', rel: 0.15 },
  { key: 'density', rel: 0.1 }, { key: 'billow', rel: 0.2 }, { key: 'focus', rel: 0.12 }, { key: 'yaw', abs: 10 }, { key: 'pitch', abs: 8 },
];

/** "Vary": the shape rerolled within a small seeded range around its current values. */
export function varyShape(shape: Partial<FartShape> | undefined, seed: number): FartShape {
  const base = sanitizeShape(shape);
  const out: FartShape = { ...base };
  VARY.forEach((v, i) => {
    const def = shapeDef(v.key);
    const current = base[v.key] ?? def.neutral ?? 1;
    const r = hashSigned(seed, i, 77);
    const next = v.abs !== undefined ? current + r * v.abs : current * (1 + r * (v.rel ?? 0));
    out[v.key] = Math.round(clamp(next, def.min, def.max) / def.step) * def.step;
  });
  if (base.duration !== undefined) out.duration = clamp(base.duration * (1 + 0.12 * hashSigned(seed, 99, 77)), 0.05, 10);
  return sanitizeShape(out);
}
