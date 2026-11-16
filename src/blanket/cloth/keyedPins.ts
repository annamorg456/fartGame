// The blanket's keyed cover and side lifts as soft pins on the cloth (SPEC §44.7, BLQ1; moved out of bake.ts in BLQ2):
// while the keyed cover moves, the head hem follows the parametric shape's head hem; a lifted side's hem follows the
// lifted parametric side; at rest everything is physics. BLQ2: while hands hold the cloth the keyed pins fade out
// (`scale`), so the hands move it. Pins only raise a particle's weight (the strongest source wins). Pure.
import { evalPoint, prepareShape, type ShapeConsts } from '../shape.ts';
import { type BakeInputs, type BakeStatic, CAPSULE_FLOATS, CAPSULE_SLOTS, PARAM_FLOATS } from './inputs.ts';

/** Cover pins: frames either side for the cover's rate, and the change over that window that pins fully. */
export const COVER_WINDOW = 3;
const COVER_PIN: [number, number] = [0.02, 0.1];
/** Side lift pins: lift values from no pin to a full pin. */
export const LIFT_PIN: [number, number] = [0.12, 0.4];

export const smoothstep = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export interface PinArrays {
  pinWeight: Float64Array;
  pinFrom: Float64Array;
  pinTo: Float64Array;
}

export class KeyedPins {
  private readonly weight: Float64Array;

  constructor(readonly statics: BakeStatic, readonly inputs: BakeInputs, readonly clothL: number, readonly clothW: number) {
    this.weight = new Float64Array((statics.na + 1) * (statics.nw + 1));
  }

  param(f: number, k: number): number {
    const c = Math.min(this.inputs.frames - 1, Math.max(0, f));
    return this.inputs.params[c * PARAM_FLOATS + k]!;
  }

  shapeAt(f: number): ShapeConsts {
    return prepareShape({
      cover: this.param(f, 0), fold: this.param(f, 1), sideLiftL: this.param(f, 2), sideLiftR: this.param(f, 3), wrinkle: 0, seed: 1,
    }, this.statics.support);
  }

  /** Cloth coordinates of particle (i, j): along from the head hem, across (+ = left, +X). */
  coords(i: number, j: number): [number, number] {
    return [(i / this.statics.na) * this.clothL, (j / this.statics.nw - 0.5) * this.clothW];
  }

  /** The side lift pin weights at frame f (left, right). */
  liftWeights(f: number): { l: number; r: number } {
    return { l: smoothstep(LIFT_PIN[0], LIFT_PIN[1], this.param(f, 2)), r: smoothstep(LIFT_PIN[0], LIFT_PIN[1], this.param(f, 3)) };
  }

  /** Writes the keyed pins for the frame from f0 to f1 (weights times `scale`) where they beat what is there. */
  apply(f0: number, f1: number, scale: number, out: PinArrays): void {
    const { na, nw } = this.statics;
    const row = nw + 1;
    const coverRate = Math.abs(this.param(f1 + COVER_WINDOW, 0) - this.param(f1 - COVER_WINDOW, 0));
    const wc = smoothstep(COVER_PIN[0], COVER_PIN[1], coverRate) * scale;
    const lifts = this.liftWeights(f1);
    const wl = lifts.l * scale;
    const wr = lifts.r * scale;
    if (wc <= 0 && wl <= 0 && wr <= 0) return;
    const weight = this.weight;
    weight.fill(0);
    const set = (i: number, j: number, k: number): void => {
      const p = i * row + j;
      if (k > weight[p]!) weight[p] = k;
    };
    if (wc > 0) {
      for (let j = 0; j <= nw; j++) {
        set(0, j, wc);
        set(1, j, wc * 0.5);
      }
    }
    for (let i = 0; i <= na; i++) {
      if (wl > 0) {
        set(i, nw, wl);
        set(i, nw - 1, wl * 0.5);
      }
      if (wr > 0) {
        set(i, 0, wr);
        set(i, 1, wr * 0.5);
      }
    }
    // Only where the keyed pin wins.
    for (let p = 0; p < weight.length; p++) if (weight[p]! <= out.pinWeight[p]!) weight[p] = 0;
    this.targets(f0, out.pinFrom);
    this.targets(f1, out.pinTo);
    for (let p = 0; p < weight.length; p++) if (weight[p]! > 0) out.pinWeight[p] = weight[p]!;
  }

  /** Parametric targets of the pinned particles at frame f (raised over the bodies). */
  private targets(f: number, out: Float64Array): void {
    const { na, nw, fabric } = this.statics;
    const c = this.shapeAt(f);
    const tmp = [0, 0, 0];
    const caps = this.inputs.capsules;
    const base = Math.min(this.inputs.frames - 1, Math.max(0, f)) * CAPSULE_SLOTS * CAPSULE_FLOATS;
    for (let i = 0; i <= na; i++) {
      for (let j = 0; j <= nw; j++) {
        const p = i * (nw + 1) + j;
        if (this.weight[p]! <= 0) continue;
        const [a, w] = this.coords(i, j);
        evalPoint(c, a, w, null, tmp);
        let y = tmp[1]!;
        for (let k = 0; k < CAPSULE_SLOTS; k++) {
          const top = capsuleTopAt(caps, base + k * CAPSULE_FLOATS, tmp[0]!, tmp[2]!);
          if (top !== null && top + fabric.margin > y && top - 0.3 < y) y = top + fabric.margin;
        }
        out[p * 3] = tmp[0]!;
        out[p * 3 + 1] = y;
        out[p * 3 + 2] = tmp[2]!;
      }
    }
  }
}

/** Top of a capsule (float array at offset o) over (x, z): the segment point nearest in plan, or null. */
export function capsuleTopAt(caps: Float32Array, o: number, x: number, z: number): number | null {
  const r = caps[o + 6]!;
  if (!(r > 0)) return null;
  const ax = caps[o]!;
  const az = caps[o + 2]!;
  const ex = caps[o + 3]! - ax;
  const ez = caps[o + 5]! - az;
  const ee = ex * ex + ez * ez;
  let t = ee > 1e-10 ? ((x - ax) * ex + (z - az) * ez) / ee : 0;
  t = Math.min(1, Math.max(0, t));
  const dx = x - (ax + ex * t);
  const dz = z - (az + ez * t);
  const left = r * r - dx * dx - dz * dz;
  if (left <= 0) return null;
  const ay = caps[o + 1]!;
  return ay + (caps[o + 4]! - ay) * t + Math.sqrt(left);
}
