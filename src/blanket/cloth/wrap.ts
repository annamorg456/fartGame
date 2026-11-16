// The burrito (SPEC §44.2, BLQ2): while a character is "wrapped in the blanket" (keyed per character), the cloth
// touching its body sticks to it in the frame of its torso, and keeps sticking as more of it touches, so a character
// rolling over winds the blanket around itself. Each captured particle keeps its place in the torso frame (pelvis
// center, hip axis, spine axis) and follows it as a soft pin; un-wrapping lets everything go. The state goes into the
// bake's checkpoints. Pure and deterministic.

/** Per body: torso origin (3), hip axis (3), spine axis (3), wrap weight. */
export const TORSO_FLOATS = 10;
/** Particles within this distance of the body's proxy surface (beyond the cloth margin) are captured. */
export const WRAP_CAPTURE = 0.03;
/** Pin weight of a full wrap. */
export const WRAP_STRENGTH = 1.6;
/** Capsule floats (ax, ay, az, bx, by, bz, r) as in inputs.ts. */
const CAP = 7;

/** A right-handed frame from the torso input at offset o: origin, X (hip axis), Y (spine, orthogonalized), Z = X × Y. */
export function torsoFrame(t: ArrayLike<number>, o: number, out: Float64Array): boolean {
  let xx = t[o + 3]!;
  let xy = t[o + 4]!;
  let xz = t[o + 5]!;
  const lx = Math.hypot(xx, xy, xz);
  if (!(lx > 1e-6)) return false;
  xx /= lx;
  xy /= lx;
  xz /= lx;
  let yx = t[o + 6]!;
  let yy = t[o + 7]!;
  let yz = t[o + 8]!;
  const d = yx * xx + yy * xy + yz * xz;
  yx -= d * xx;
  yy -= d * xy;
  yz -= d * xz;
  const ly = Math.hypot(yx, yy, yz);
  if (!(ly > 1e-6)) return false;
  yx /= ly;
  yy /= ly;
  yz /= ly;
  out[0] = t[o]!;
  out[1] = t[o + 1]!;
  out[2] = t[o + 2]!;
  out[3] = xx;
  out[4] = xy;
  out[5] = xz;
  out[6] = yx;
  out[7] = yy;
  out[8] = yz;
  out[9] = xy * yz - xz * yy;
  out[10] = xz * yx - xx * yz;
  out[11] = xx * yy - xy * yx;
  return true;
}

const toLocal = (f: Float64Array, px: number, py: number, pz: number, out: Float64Array, o: number): void => {
  const dx = px - f[0]!;
  const dy = py - f[1]!;
  const dz = pz - f[2]!;
  out[o] = dx * f[3]! + dy * f[4]! + dz * f[5]!;
  out[o + 1] = dx * f[6]! + dy * f[7]! + dz * f[8]!;
  out[o + 2] = dx * f[9]! + dy * f[10]! + dz * f[11]!;
};

const toWorld = (f: Float64Array, l: Float64Array, o: number, out: Float64Array, w: number): void => {
  const a = l[o]!;
  const b = l[o + 1]!;
  const c = l[o + 2]!;
  out[w] = f[0]! + a * f[3]! + b * f[6]! + c * f[9]!;
  out[w + 1] = f[1]! + a * f[4]! + b * f[7]! + c * f[10]!;
  out[w + 2] = f[2]! + a * f[5]! + b * f[8]! + c * f[11]!;
};

/** Distance from a point to a capsule's surface (negative inside); capsule floats at caps[o]. */
function surfaceDistance(caps: ArrayLike<number>, o: number, px: number, py: number, pz: number): number {
  const r = caps[o + 6]!;
  if (!(r > 0)) return Infinity;
  const ax = caps[o]!;
  const ay = caps[o + 1]!;
  const az = caps[o + 2]!;
  const ex = caps[o + 3]! - ax;
  const ey = caps[o + 4]! - ay;
  const ez = caps[o + 5]! - az;
  const ee = ex * ex + ey * ey + ez * ez;
  let t = ee > 1e-12 ? ((px - ax) * ex + (py - ay) * ey + (pz - az) * ez) / ee : 0;
  t = Math.min(1, Math.max(0, t));
  return Math.hypot(px - ax - ex * t, py - ay - ey * t, pz - az - ez * t) - r;
}

export class ClothWrap {
  /** Body index per particle (−1 = free). */
  readonly body: Int32Array;
  /** Torso-frame position per particle. */
  readonly local: Float64Array;
  private readonly f0 = new Float64Array(12);
  private readonly f1 = new Float64Array(12);

  constructor(readonly n: number, readonly bodies: number, readonly slotsPerBody: number) {
    this.body = new Int32Array(n).fill(-1);
    this.local = new Float64Array(n * 3);
  }

  /** Particles held by body b (tests). */
  count(b: number): number {
    let c = 0;
    for (let p = 0; p < this.n; p++) if (this.body[p] === b) c++;
    return c;
  }

  /**
   * Updates the wrap for a frame and writes its pins (stronger weight wins). `torso0` / `torso1`: TORSO_FLOATS per
   * body at the frame's start and end; `caps1`: the frame-end capsules (CAP floats per slot, slotsPerBody per body).
   */
  update(x: ArrayLike<number>, torso0: ArrayLike<number>, torso1: ArrayLike<number>, caps1: ArrayLike<number>, margin: number,
    pinWeight: Float64Array, pinFrom: Float64Array, pinTo: Float64Array): void {
    for (let b = 0; b < this.bodies; b++) {
      const o = b * TORSO_FLOATS;
      const w = torso1[o + 9]!;
      if (!(w > 0) || !torsoFrame(torso1, o, this.f1)) {
        for (let p = 0; p < this.n; p++) if (this.body[p] === b) this.body[p] = -1;
        continue;
      }
      if (!torsoFrame(torso0, o, this.f0)) this.f0.set(this.f1);
      // Capture the free cloth touching the body now.
      const reach = margin + WRAP_CAPTURE;
      for (let p = 0; p < this.n; p++) {
        if (this.body[p] !== -1) continue;
        const px = x[p * 3]!;
        const py = x[p * 3 + 1]!;
        const pz = x[p * 3 + 2]!;
        for (let k = 0; k < this.slotsPerBody; k++) {
          if (surfaceDistance(caps1, (b * this.slotsPerBody + k) * CAP, px, py, pz) < reach) {
            this.body[p] = b;
            toLocal(this.f0, px, py, pz, this.local, p * 3);
            break;
          }
        }
      }
      const weight = WRAP_STRENGTH * w;
      for (let p = 0; p < this.n; p++) {
        if (this.body[p] !== b || weight <= pinWeight[p]!) continue;
        pinWeight[p] = weight;
        toWorld(this.f0, this.local, p * 3, pinFrom, p * 3);
        toWorld(this.f1, this.local, p * 3, pinTo, p * 3);
      }
    }
  }

  /** Serializes the state (4 floats per particle). */
  save(out: Float64Array, o: number): void {
    for (let p = 0; p < this.n; p++) {
      out[o + p * 4] = this.body[p]!;
      out[o + p * 4 + 1] = this.local[p * 3]!;
      out[o + p * 4 + 2] = this.local[p * 3 + 1]!;
      out[o + p * 4 + 3] = this.local[p * 3 + 2]!;
    }
  }

  load(src: Float64Array, o: number): void {
    for (let p = 0; p < this.n; p++) {
      const b = Math.round(src[o + p * 4] ?? -1);
      this.body[p] = b >= 0 && b < this.bodies ? b : -1;
      this.local[p * 3] = src[o + p * 4 + 1] ?? 0;
      this.local[p * 3 + 1] = src[o + p * 4 + 2] ?? 0;
      this.local[p * 3 + 2] = src[o + p * 4 + 3] ?? 0;
    }
  }

  get stateSize(): number {
    return this.n * 4;
  }
}
