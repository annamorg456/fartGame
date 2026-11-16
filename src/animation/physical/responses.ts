// Physical response layer (ANQ3, SPEC §44.6): bodies react to forces. Deterministic and filter-based like FLESH1 and
// HAIR1: every term is a pure function of the scene time and the document, so scrubbing and rendering match.
//   - impulse responses: a landing, being sat on, a stack member hopping on, a push, a fart blast in the face (head
//     recoil), a whoopee cushion jolt. Each is the closed-form impulse response of a damped oscillator,
//       h(τ) = e^(−ζωτ) · sin(ω_d τ) / peak       (τ = time since the impulse, 0 before it)
//     on a recipe of bones (pelvis → spine → neck → head and the arms lag a little each: overlapping action); the first
//     lobe is the push, the overshoot and the settle follow;
//   - continuous terms: the sitting slump (spine compression under the body's weight), the lean weight transfer, and
//     the pendulum arm swing and head bob (windowed spring filters over the root path and the chest, physicalSwing.ts).
// Rotations are degrees about the character's root axes (X = its left, Y = up, Z = forward), applied to the posed
// bones by rig.ts (positive X tips a bone's "up" forward: the spine flexes, a hanging arm swings back). Pure.

export type Euler3 = [number, number, number];

/** What happened to the body. */
export type ImpulseKind = 'landing' | 'satOn' | 'hopOn' | 'push' | 'blast' | 'jolt';

export interface PhysicalImpulse {
  /** Scene time of the impulse (s). */
  t: number;
  kind: ImpulseKind;
  /** 1 = a typical one (clamped 0–2). */
  strength: number;
  /**
   * Direction the force pushes the body in its own frame ([x, z]: X = its left, Z = its front). Used by push and blast
   * (a fart in the face from the front pushes toward −Z); absent = `world`, else straight back.
   */
  dir?: readonly [number, number];
  /** The force's direction in world (the layer turns it into the body's frame when `dir` is absent). */
  world?: readonly [number, number, number];
  /** Stable id (sorting, cache keys). */
  key: string;
}

/** One bone of a recipe: its rotation per unit strength and its lag behind the impulse (s). */
interface RecipeBone {
  bone: string;
  /** Degrees at strength 1 (vertical kinds) or per unit of the push direction (directional kinds: see below). */
  deg: Euler3;
  delay: number;
}

export interface ResponseShape {
  /** Natural frequency (Hz) and damping ratio of the body's answer. */
  freq: number;
  damping: number;
  /**
   * Directional kinds lean the listed bones along the push: deg[0] is the lean (degrees per unit strength) toward the
   * push direction, deg[1] a turn away from it (Y, signed by the side the push comes from), deg[2] unused.
   */
  directional: boolean;
  bones: readonly RecipeBone[];
}

const b = (bone: string, deg: Euler3, delay: number): RecipeBone => ({ bone, deg, delay });

/**
 * Recipes (untuned first values). Arms: + Z lifts the left arm out and − Z the right one; + X swings a hanging arm back.
 * Landing and being sat on compress (flex forward, head nods after the chest), the jolt extends (the cushion fires
 * under the seat), the blast and the push lean the head and chest along the force.
 */
export const RESPONSE_SHAPES: Readonly<Record<ImpulseKind, ResponseShape>> = {
  landing: {
    freq: 2.2, damping: 0.36, directional: false,
    bones: [
      b('spine_01', [5, 0, 0], 0), b('spine_02', [4, 0, 0], 0.02), b('spine_03', [3.5, 0, 0], 0.04),
      b('neck_01', [3, 0, 0], 0.07), b('head', [6, 0, 0], 0.09),
      b('clavicle_l', [0, 0, -4], 0.03), b('clavicle_r', [0, 0, 4], 0.03),
      b('upperarm_l', [-4, 0, 9], 0.05), b('upperarm_r', [-4, 0, -9], 0.06),
      b('lowerarm_l', [0, 0, 6], 0.09), b('lowerarm_r', [0, 0, -6], 0.1),
    ],
  },
  satOn: {
    freq: 2.6, damping: 0.3, directional: false,
    bones: [
      b('spine_01', [7, 0, 0], 0), b('spine_02', [6, 0, 0], 0.02), b('spine_03', [5, 0, 0], 0.035),
      b('neck_01', [4, 0, 0], 0.06), b('head', [9, 0, 0], 0.08),
      b('clavicle_l', [0, 0, -5], 0.02), b('clavicle_r', [0, 0, 5], 0.02),
      b('upperarm_l', [-6, 0, 14], 0.04), b('upperarm_r', [-6, 0, -14], 0.05),
      b('lowerarm_l', [0, 0, 10], 0.08), b('lowerarm_r', [0, 0, -10], 0.09),
      b('hand_l', [0, 0, 8], 0.11), b('hand_r', [0, 0, -8], 0.12),
    ],
  },
  hopOn: {
    freq: 2.4, damping: 0.34, directional: false,
    bones: [
      b('spine_02', [3, 0, 0], 0.02), b('spine_03', [3, 0, 0], 0.04), b('neck_01', [2, 0, 0], 0.06), b('head', [5, 0, 0], 0.08),
      b('upperarm_l', [-3, 0, 6], 0.05), b('upperarm_r', [-3, 0, -6], 0.06),
    ],
  },
  push: {
    freq: 1.8, damping: 0.4, directional: true,
    bones: [
      b('spine_01', [4, 0, 0], 0), b('spine_02', [4, 0, 0], 0.03), b('spine_03', [3, 0, 0], 0.05),
      b('neck_01', [-2, 0, 0], 0.08), b('head', [-4, 3, 0], 0.1),
      b('upperarm_l', [-7, 0, 0], 0.06), b('upperarm_r', [-7, 0, 0], 0.07),
    ],
  },
  blast: {
    freq: 3, damping: 0.42, directional: true,
    bones: [
      b('spine_03', [3, 0, 0], 0.03), b('neck_01', [5, 0, 0], 0), b('head', [10, 8, 0], 0.01),
      b('clavicle_l', [0, 0, 3], 0.05), b('clavicle_r', [0, 0, -3], 0.05),
    ],
  },
  jolt: {
    freq: 3.2, damping: 0.34, directional: false,
    bones: [
      b('spine_01', [-4, 0, 0], 0), b('spine_02', [-3, 0, 0], 0.02), b('spine_03', [-3, 0, 0], 0.03),
      b('neck_01', [-3, 0, 0], 0.05), b('head', [-6, 0, 0], 0.07),
      b('clavicle_l', [0, 0, 7], 0.02), b('clavicle_r', [0, 0, -7], 0.02),
      b('upperarm_l', [-5, 0, 12], 0.04), b('upperarm_r', [-5, 0, -12], 0.05),
      b('lowerarm_l', [0, 0, 8], 0.08), b('lowerarm_r', [0, 0, -8], 0.08),
    ],
  },
};

/** No bone turns further than this (degrees per axis) from the summed responses. */
export const MAX_RESPONSE_DEG = 28;
/** Per-character "Physicality" when the document has none (0 = no physical layer, 1 = strong). */
export const DEFAULT_PHYSICALITY = 0.5;
/** The envelope falls below this share of its peak at the settle time. */
const SETTLE_SHARE = 0.02;

export const clampPhysicality = (v: number | undefined): number => Math.min(1, Math.max(0, Number.isFinite(v) ? (v as number) : DEFAULT_PHYSICALITY));

const clampUnit = (v: number | undefined): number => Math.min(1, Math.max(-1, Number.isFinite(v) ? (v as number) : 0));

/** The body's mass factors (BODY sliders): heavier bodies answer slower and a little bigger, muscular ones firmer. */
export interface BodyFactors {
  /** Multiplies every response's frequency. */
  freq: number;
  /** Multiplies every response's amplitude. */
  gain: number;
  /** How far the spine compresses when sitting (multiplies the slump). */
  slump: number;
}

export function bodyFactors(body: { weight?: number; muscle?: number } | undefined): BodyFactors {
  const w = clampUnit(body?.weight);
  const m = clampUnit(body?.muscle);
  return {
    freq: Math.max(0.7, 1 - 0.12 * w + 0.08 * m),
    gain: Math.max(0.6, 1 + 0.15 * w - 0.12 * m),
    slump: Math.max(0.4, 1 + 0.45 * w - 0.3 * m),
  };
}

/** The shape's angular frequencies: ω, ζω and the damped ω_d (rad/s). */
function omegas(freq: number, damping: number): { w: number; decay: number; wd: number } {
  const w = 2 * Math.PI * Math.max(0.1, freq);
  const z = Math.min(0.95, Math.max(0.05, damping));
  return { w, decay: z * w, wd: w * Math.sqrt(1 - z * z) };
}

/** Time of the response's first peak (s) and its raw value there. */
function peakOf(freq: number, damping: number): { at: number; value: number } {
  const { decay, wd } = omegas(freq, damping);
  const at = Math.atan2(wd, decay) / wd;
  return { at, value: Math.exp(-decay * at) * Math.sin(wd * at) };
}

/**
 * The unit impulse response at τ seconds after the impulse: 0 before it, 1 at the first peak, then an overshoot of the
 * opposite sign and a settle. A pure function of τ.
 */
export function impulseResponse(tau: number, freq: number, damping: number): number {
  if (!(tau > 0)) return 0;
  const { decay, wd } = omegas(freq, damping);
  return Math.exp(-decay * tau) * Math.sin(wd * tau) / peakOf(freq, damping).value;
}

/** Seconds after the impulse until the envelope stays below 2 % of the peak (the response has settled). */
export function settleTime(freq: number, damping: number): number {
  const { decay } = omegas(freq, damping);
  const peak = peakOf(freq, damping).value;
  return Math.log(1 / (SETTLE_SHARE * peak)) / decay;
}

/** The longest settle time of any shape at the slowest body (impulses older than this are skipped). */
export const RESPONSE_WINDOW = Math.max(...Object.values(RESPONSE_SHAPES).map((s) => settleTime(s.freq * 0.7, s.damping))) + 0.2;

export interface ResponseOptions {
  /** Physicality (0–1): 0.5 = the recipes as written, 1 = twice. */
  amount: number;
  body: BodyFactors;
  /** Share of the arms and of the head still free for the layer (keyed upper / head actions win: 1 − their weight). */
  arms?: number;
  head?: number;
  /** Turns a world direction into the body's frame ([x, z]: its left and its front). */
  toBody?: (world: readonly [number, number, number]) => readonly [number, number];
}

const ARM = /^(clavicle|upperarm|lowerarm|hand)_[lr]$/;
const HEAD = /^(neck_01|head)$/;

/** Rotations of one impulse at time t into `out` (bone → degrees, summed). */
function addImpulse(out: Map<string, Euler3>, impulse: PhysicalImpulse, t: number, opts: ResponseOptions): void {
  const shape = RESPONSE_SHAPES[impulse.kind];
  const tau = t - impulse.t;
  if (!(tau > 0) || tau > RESPONSE_WINDOW) return;
  const strength = Math.min(2, Math.max(0, Number.isFinite(impulse.strength) ? impulse.strength : 0));
  const gain = strength * (opts.amount / DEFAULT_PHYSICALITY) * opts.body.gain;
  if (gain <= 0) return;
  const freq = shape.freq * opts.body.freq;
  let dx = 0;
  let dz = 0;
  if (shape.directional) {
    const [x, z] = impulse.dir ?? (impulse.world && opts.toBody ? opts.toBody(impulse.world) : [0, -1]);
    const len = Math.hypot(x, z);
    [dx, dz] = len > 1e-6 ? [x / len, z / len] : [0, -1];
  }
  for (const { bone, deg, delay } of shape.bones) {
    const h = impulseResponse(tau - delay, freq, shape.damping) * gain;
    if (h === 0) continue;
    const share = ARM.test(bone) ? opts.arms ?? 1 : HEAD.test(bone) ? opts.head ?? 1 : 1;
    if (share <= 0) continue;
    let r: Euler3;
    if (shape.directional) {
      // Leaning toward (dx, dz): + X tips up toward + Z, − Z tips it toward + X; the turn looks away from the source,
      // fully from 30° off the front or back, less toward them and none straight on (a blast from straight above a
      // face-up body, dx ≈ 0, no longer flips the head between full turns either way per fart).
      const turn = Math.max(-1, Math.min(1, 2 * dx));
      r = [deg[0] * dz, deg[1] * turn, -deg[0] * dx];
    } else {
      r = [deg[0], deg[1], deg[2]];
    }
    const acc = out.get(bone) ?? [0, 0, 0];
    for (let i = 0; i < 3; i++) acc[i]! += r[i]! * h * share;
    out.set(bone, acc);
  }
}

/** Every impulse's rotations at scene time t, summed per bone and clamped (empty when nothing is moving). */
export function responseRotations(impulses: readonly PhysicalImpulse[], t: number, opts: ResponseOptions): Map<string, Euler3> {
  const out = new Map<string, Euler3>();
  if (!(opts.amount > 0)) return out;
  for (const impulse of impulses) addImpulse(out, impulse, t, opts);
  for (const r of out.values()) for (let i = 0; i < 3; i++) r[i] = Math.min(MAX_RESPONSE_DEG, Math.max(-MAX_RESPONSE_DEG, r[i]!));
  return out;
}

/** Adds `degrees` to a bone of a rotation map (continuous terms on top of the impulses). */
export function addRotation(out: Map<string, Euler3>, bone: string, degrees: Euler3, scale = 1): void {
  if (scale === 0 || (degrees[0] === 0 && degrees[1] === 0 && degrees[2] === 0)) return;
  const acc = out.get(bone) ?? [0, 0, 0];
  for (let i = 0; i < 3; i++) acc[i]! += degrees[i]! * scale;
  out.set(bone, acc);
}

/** Sitting slump (spine compression under the body's weight) at full sit, degrees at physicality 0.5 and a neutral body. */
export const SLUMP: ReadonlyArray<[string, Euler3]> = [
  ['spine_01', [3, 0, 0]], ['spine_02', [2.5, 0, 0]], ['spine_03', [2, 0, 0]], ['neck_01', [1.5, 0, 0]], ['head', [-2.5, 0, 0]],
  ['clavicle_l', [1.5, 0, -1.5]], ['clavicle_r', [1.5, 0, 1.5]],
];

/** The slump for a sitting share (0–1 of the base pose that sits) into `out`. */
export function addSlump(out: Map<string, Euler3>, sitShare: number, opts: Pick<ResponseOptions, 'amount' | 'body'>): void {
  const s = Math.min(1, Math.max(0, sitShare)) * (opts.amount / DEFAULT_PHYSICALITY) * opts.body.slump;
  if (!(s > 0)) return;
  for (const [bone, deg] of SLUMP) addRotation(out, bone, deg, s);
}

/** Lean weight transfer: the slow shift of weight between the legs of a body leaning on something (period, s). */
export const LEAN_PERIOD = 5.5;

/**
 * Leaning (a lean clip on the base): the hips settle back, the chest rounds, the head comes forward to stay level, and
 * the weight shifts slowly from leg to leg (seeded phase). `leanShare` 0–1.
 */
export function addLean(out: Map<string, Euler3>, leanShare: number, t: number, seed: number, opts: Pick<ResponseOptions, 'amount' | 'body'>): void {
  const s = Math.min(1, Math.max(0, leanShare)) * (opts.amount / DEFAULT_PHYSICALITY);
  if (!(s > 0)) return;
  const phase = ((seed % 997) / 997) * 2 * Math.PI;
  const shift = Math.sin((2 * Math.PI * t) / LEAN_PERIOD + phase);
  addRotation(out, 'pelvis', [-2, 0, 2.2 * shift], s);
  addRotation(out, 'spine_01', [1.5, 0, -1.2 * shift], s);
  addRotation(out, 'spine_03', [2, 0, -0.8 * shift], s);
  addRotation(out, 'head', [1.5, 0, 0.6 * shift], s);
  // The thighs counter the pelvis so the feet stay planted.
  addRotation(out, 'thigh_l', [2, 0, -2.2 * shift], s);
  addRotation(out, 'thigh_r', [2, 0, -2.2 * shift], s);
}

/** Clamps every bone of a rotation map to ±MAX_RESPONSE_DEG (after the continuous terms were added). */
export function clampRotations(out: Map<string, Euler3>): Map<string, Euler3> {
  for (const r of out.values()) for (let i = 0; i < 3; i++) r[i] = Math.min(MAX_RESPONSE_DEG, Math.max(-MAX_RESPONSE_DEG, r[i]!));
  return out;
}

/** A stable signature of impulses (the runtime skips work when nothing changed). */
export function impulsesKey(impulses: readonly PhysicalImpulse[]): string {
  return impulses.map((i) => `${i.key}@${i.t.toFixed(4)}:${i.kind}:${i.strength.toFixed(3)}:${i.dir?.join(',') ?? ''}:${i.world?.join(',') ?? ''}`).join('|');
}
