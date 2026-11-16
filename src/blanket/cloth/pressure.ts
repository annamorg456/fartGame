// Trapped gas as pressure (SPEC §44.2, BLQ2): every trapped fart (BL3, §38.2) injects its amount into a gas pocket
// under the cloth at the farter's hips over 0.3 s (the recorder writes the injections per frame, inputs.ts `bumps`).
// A pocket holds a volume of gas (GAS_VOLUME per unit amount) and pushes the cloth over it up until the space under
// the cloth there has grown by that volume: an upward acceleration that carries the cloth's weight at the target and
// more below it, falling off as a Gaussian around the pocket. Pockets leak (the blanket's `leak`) and vent quickly
// where the cloth actually opens (openings.ts), so a lifted side lets the puff down. State goes into checkpoints.
// Pure and deterministic.

/** Pockets (one per bump slot of the inputs). */
export const POCKETS = 4;
/** Inputs per pocket and frame: x, z (bed space), sigma (m), amount injected this frame. */
export const POCKET_INPUT_FLOATS = 4;
/** State per pocket: amount, x, z, sigma, baseline volume (−1 = unset). */
export const POCKET_STATE_FLOATS = 5;
/** Gas volume (m³) per unit amount (a size-1 fart puffs a dome about 50 cm across and 8–10 cm high). */
export const GAS_VOLUME = 0.012;
/** The most gas a pocket holds (amount units): bigger farts push the cloth no further. */
export const MAX_AMOUNT = 4;
/** Below this a pocket is empty (its baseline resets). */
export const EMPTY_AMOUNT = 0.02;
/** Lift stiffness: extra accelerations (in g) per unit volume deficit ratio. */
const STIFFNESS = 3;
/** Venting: rate (1/s) per m² of opening, capped. */
export const VENT_RATE = 120;
const MAX_VENT = 14;
/** The widest pocket (Gaussian sigma, m). */
const MAX_SIGMA = 0.45;
const G = 9.81;

/** Leak time constant (s) for the blanket's leak 0–1 (0.1 → about 7 s). */
export const leakTau = (leak: number): number => 8 * (1 - 0.85 * Math.min(1, Math.max(0, leak)));

/** The region the pockets act in (bed space): over the mattress, below the given height. */
export interface PressureRegion {
  halfWidth: number;
  z0: number;
  z1: number;
  top: number;
  /** Area per particle (m²). */
  cell: number;
}

export class GasPockets {
  readonly state = new Float64Array(POCKETS * POCKET_STATE_FLOATS);

  constructor() {
    for (let k = 0; k < POCKETS; k++) this.state[k * POCKET_STATE_FLOATS + 4] = -1;
  }

  amount(k: number): number {
    return this.state[k * POCKET_STATE_FLOATS]!;
  }

  total(): number {
    let s = 0;
    for (let k = 0; k < POCKETS; k++) s += this.amount(k);
    return s;
  }

  /** Adds a frame's injections (POCKET_INPUT_FLOATS per pocket at `inputs[o]`). */
  inject(inputs: ArrayLike<number>, o: number): void {
    for (let k = 0; k < POCKETS; k++) {
      const i = o + k * POCKET_INPUT_FLOATS;
      const add = inputs[i + 3]!;
      if (!(add > 0)) continue;
      const s = k * POCKET_STATE_FLOATS;
      const had = this.state[s]!;
      const total = Math.min(MAX_AMOUNT, had + add);
      // The pocket moves toward where the new gas comes in, by its share.
      const u = had > EMPTY_AMOUNT ? add / (had + add) : 1;
      this.state[s + 1] = this.state[s + 1]! + (inputs[i]! - this.state[s + 1]!) * u;
      this.state[s + 2] = this.state[s + 2]! + (inputs[i + 1]! - this.state[s + 2]!) * u;
      this.state[s + 3] = Math.max(this.state[s + 3]! * (1 - u), inputs[i + 2]!);
      if (had <= EMPTY_AMOUNT) this.state[s + 4] = -1;
      this.state[s] = total;
    }
  }

  /** Leaks and vents over dt: `leak` the blanket's 0–1, `openArea` the cloth's open hem area (m²). */
  decay(dt: number, leak: number, openArea: number): void {
    const rate = 1 / leakTau(leak) + Math.min(MAX_VENT, VENT_RATE * Math.max(0, openArea));
    const keep = Math.exp(-rate * dt);
    for (let k = 0; k < POCKETS; k++) {
      const s = k * POCKET_STATE_FLOATS;
      this.state[s] = this.state[s]! * keep;
      if (this.state[s]! < EMPTY_AMOUNT) {
        this.state[s] = 0;
        this.state[s + 4] = -1;
      }
    }
  }

  /** Pocket k's spread (m) at its amount. */
  sigma(k: number): number {
    const s = k * POCKET_STATE_FLOATS;
    return Math.min(MAX_SIGMA, this.state[s + 3]! * (1 + 0.4 * Math.sqrt(this.state[s]!)));
  }

  /**
   * Upward accelerations (m/s², added to `lift`, one per particle) from every pocket for the cloth at `x`. A pocket's
   * baseline volume is the space under the cloth when it starts filling.
   */
  lift(x: ArrayLike<number>, n: number, region: PressureRegion, lift: Float64Array): void {
    for (let k = 0; k < POCKETS; k++) {
      const s = k * POCKET_STATE_FLOATS;
      const amount = this.state[s]!;
      if (amount <= EMPTY_AMOUNT) continue;
      const px = this.state[s + 1]!;
      const pz = this.state[s + 2]!;
      const sigma = Math.max(0.05, this.sigma(k));
      const inv = 1 / (2 * sigma * sigma);
      const reach2 = 9 * sigma * sigma;
      let volume = 0;
      for (let p = 0; p < n; p++) {
        const g = this.weight(x, p, px, pz, inv, reach2, region);
        if (g > 0) volume += g * Math.max(0, x[p * 3 + 1]! - region.top) * region.cell;
      }
      if (this.state[s + 4]! < 0) this.state[s + 4] = volume;
      const want = GAS_VOLUME * amount;
      const ratio = (this.state[s + 4]! + want - volume) / want;
      const a = G * Math.max(0, 1 + STIFFNESS * Math.min(1, ratio));
      if (a <= 0) continue;
      for (let p = 0; p < n; p++) {
        const g = this.weight(x, p, px, pz, inv, reach2, region);
        if (g > 0) lift[p] = lift[p]! + a * g;
      }
    }
  }

  /** Gaussian weight of particle p for a pocket (0 outside the covered region or far away). */
  private weight(x: ArrayLike<number>, p: number, px: number, pz: number, inv: number, reach2: number, r: PressureRegion): number {
    const cx = x[p * 3]!;
    const cy = x[p * 3 + 1]!;
    const cz = x[p * 3 + 2]!;
    if (Math.abs(cx) > r.halfWidth || cz < r.z0 || cz > r.z1 || cy < r.top || cy > r.top + 0.8) return 0;
    const d2 = (cx - px) * (cx - px) + (cz - pz) * (cz - pz);
    return d2 < reach2 ? Math.exp(-d2 * inv) : 0;
  }

  save(out: Float64Array, o: number): void {
    out.set(this.state, o);
  }

  load(src: Float64Array, o: number): void {
    for (let i = 0; i < this.state.length; i++) this.state[i] = src[o + i] ?? (i % POCKET_STATE_FLOATS === 4 ? -1 : 0);
  }

  get stateSize(): number {
    return this.state.length;
  }
}

/** Inflate time (s) over which a fart's gas enters its pocket. */
export const INJECT_TIME = 0.3;

/**
 * The share of a fart's amount injected in the frame ending at time t (frame length dt), for a fart at tFart: its gas
 * enters linearly over INJECT_TIME.
 */
export function injectShare(tFart: number, t: number, dt: number): number {
  const a = Math.max(t - dt, tFart);
  const b = Math.min(t, tFart + INJECT_TIME);
  return b > a ? (b - a) / INJECT_TIME : 0;
}
