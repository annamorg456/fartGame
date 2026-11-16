// Capsule heightfield (SPEC §28.1, §29.8, BL1): the height of the bodies on a bed above its mattress top, on a 64 × 48
// grid (along × across) in bed space, rebuilt on the CPU each frame from the body proxy capsules of every character
// over the bed (cap 72 = 6 × 12). The raw field is dilated and blurred into a soft skirt (the cloth bridges between
// knees and feet), then maxed with the raw field so the smoothing never lowers a body top: the blanket rests on the
// body and never cuts through it. Fart bumps (§28.1 item 7) add a Gaussian on top. Pure: no three.js.
import type { BedSupport } from './model.ts';

type Vec3 = [number, number, number];

export const FIELD_NX = 48;
export const FIELD_NZ = 64;
/** BL3: 6 bodies × 16 (the 12 proxy capsules plus feet and hands) plus the two pillows. */
export const MAX_FIELD_CAPSULES = 100;
/** Clothing and blanket underside clearance added to every capsule radius (m). */
export const FIELD_INFLATE = 0.02;
/** Margin of the field past the mattress sides and foot (m). */
const MARGIN = 0.05;
/** BL3 (§38.3): beds' fields reach this far past the foot edge, so the foot hang can drape over a body kneeling there. */
export const FOOT_EXTENSION = 0.4;
/** Past the foot edge only low bodies count (kneeling, feet sticking out), not people standing at the foot. */
const EXTENSION_MAX_HEIGHT = 0.45;
/** BL3 (§38.1): a capsule's weight fades over its last 5 cm entering or leaving the mattress area (no popping). */
export const FADE_DISTANCE = 0.05;

/** A capsule in bed space. */
export interface FieldCapsule {
  a: Vec3;
  b: Vec3;
  radius: number;
  /** 0–1 (default 1): scales the capsule's heights (BL3 fade at the mattress border). */
  weight?: number;
}

/**
 * The fade weight of a bed-space capsule (§38.1): 0 while it only touches the mattress area (x within ±halfWidth, z in
 * [z0, z1]), 1 once it reaches FADE_DISTANCE into it, smooth in between.
 */
export function capsuleFade(c: FieldCapsule, halfWidth: number, z0: number, z1: number): number {
  const minX = Math.min(c.a[0], c.b[0]) - c.radius;
  const maxX = Math.max(c.a[0], c.b[0]) + c.radius;
  const minZ = Math.min(c.a[2], c.b[2]) - c.radius;
  const maxZ = Math.max(c.a[2], c.b[2]) + c.radius;
  const depth = Math.min(maxX + halfWidth, halfWidth - minX, maxZ - z0, z1 - minZ, maxX - minX, maxZ - minZ);
  const u = Math.min(1, Math.max(0, depth / FADE_DISTANCE));
  return u * u * (3 - 2 * u);
}

/**
 * Highest point of a capsule on the vertical line through (x, z), or null when the line misses it. Exact: along the
 * segment, height(t) = y(t) + √(r² − d(t)²) is concave, so its maximum is the clamped stationary point.
 */
export function capsuleTop(c: FieldCapsule, x: number, z: number): number | null {
  const hx = c.b[0] - c.a[0];
  const hz = c.b[2] - c.a[2];
  const dy = c.b[1] - c.a[1];
  const l2 = hx * hx + hz * hz;
  const px = x - c.a[0];
  const pz = z - c.a[2];
  const r2 = c.radius * c.radius;
  let t: number;
  if (l2 < 1e-10) {
    t = dy > 0 ? 1 : 0;
  } else {
    const tp = (px * hx + pz * hz) / l2;
    const ex = px - hx * tp;
    const ez = pz - hz * tp;
    const rho2 = r2 - (ex * ex + ez * ez);
    if (rho2 <= 0) return null;
    const l = Math.sqrt(l2);
    t = tp + (dy * Math.sqrt(rho2)) / (l * Math.sqrt(l2 + dy * dy));
    t = Math.min(1, Math.max(0, t));
  }
  const qx = px - hx * t;
  const qz = pz - hz * t;
  const left = r2 - (qx * qx + qz * qz);
  if (left < 0) return null;
  return c.a[1] + dy * t + Math.sqrt(left);
}

/** PERF6: the capsule build() rasterizes (inflated), reused instead of one object per capsule and build. */
const BUILD_CAPSULE: FieldCapsule = { a: [0, 0, 0], b: [0, 0, 0], radius: 0 };

export class Heightfield {
  readonly nx: number;
  readonly nz: number;
  /** Smoothed heights above the mattress top (≥ 0), row-major: data[iz * nx + ix]. */
  readonly data: Float32Array;
  /** The unsmoothed body tops of the last build (CLIP2: pressing from above never goes below them). */
  readonly raw: Float32Array;
  private readonly tmp: Float32Array;
  x0 = 0;
  z0 = 0;
  dx = 1;
  dz = 1;
  top = 0;
  /** Bed-space z of the mattress foot edge plus the margin (cells past it are the BL3 foot extension). */
  footZ = 0;
  /** Bumped on every rebuild (consumers compare it to skip work). */
  version = 0;
  /** True when the field holds anything above zero. */
  any = false;

  constructor(support: BedSupport, nx = FIELD_NX, nz = FIELD_NZ) {
    this.nx = nx;
    this.nz = nz;
    this.data = new Float32Array(nx * nz);
    this.raw = new Float32Array(nx * nz);
    this.tmp = new Float32Array(nx * nz);
    this.setSupport(support);
  }

  setSupport(s: BedSupport): void {
    const half = s.width / 2 + MARGIN;
    const head = s.centerZ - s.length / 2;
    this.footZ = s.centerZ + s.length / 2 + MARGIN;
    const foot = this.footZ + (s.kind === 'couch' ? 0 : FOOT_EXTENSION);
    this.x0 = -half;
    this.dx = (2 * half) / this.nx;
    this.z0 = head;
    this.dz = (foot - head) / this.nz;
    this.top = s.top;
  }

  /** Rebuilds the field from bed-space capsules (only the first MAX_FIELD_CAPSULES count), then smooths it. */
  build(capsules: readonly FieldCapsule[], inflate = FIELD_INFLATE): void {
    const { nx, nz, raw } = this;
    raw.fill(0);
    const n = Math.min(capsules.length, MAX_FIELD_CAPSULES);
    let any = false;
    for (let k = 0; k < n; k++) {
      const src = capsules[k]!;
      const weight = src.weight ?? 1;
      if (!(weight > 0)) continue;
      const c = BUILD_CAPSULE;
      c.a = src.a;
      c.b = src.b;
      c.radius = src.radius + inflate;
      // Skip capsules entirely below the mattress top.
      if (Math.max(c.a[1], c.b[1]) + c.radius <= this.top) continue;
      const ix0 = Math.max(0, Math.floor((Math.min(c.a[0], c.b[0]) - c.radius - this.x0) / this.dx));
      const ix1 = Math.min(nx - 1, Math.floor((Math.max(c.a[0], c.b[0]) + c.radius - this.x0) / this.dx));
      const iz0 = Math.max(0, Math.floor((Math.min(c.a[2], c.b[2]) - c.radius - this.z0) / this.dz));
      const iz1 = Math.min(nz - 1, Math.floor((Math.max(c.a[2], c.b[2]) + c.radius - this.z0) / this.dz));
      for (let iz = iz0; iz <= iz1; iz++) {
        const z = this.z0 + (iz + 0.5) * this.dz;
        const past = z > this.footZ;
        for (let ix = ix0; ix <= ix1; ix++) {
          const y = capsuleTop(c, this.x0 + (ix + 0.5) * this.dx, z);
          if (y === null) continue;
          const h = (y - this.top) * weight;
          if (past && h > EXTENSION_MAX_HEIGHT) continue;
          const i = iz * nx + ix;
          if (h > raw[i]!) {
            raw[i] = h;
            any = true;
          }
        }
      }
    }
    this.any = any;
    if (any) this.smooth();
    else this.data.fill(0);
    this.version++;
  }

  /** Dilate (radius 1), blur (box radius 2, twice), then max with the raw field. */
  private smooth(): void {
    const { raw, data, tmp, nx, nz } = this;
    data.set(raw);
    pass(data, tmp, nx, nz, 1, true, 'max');
    pass(tmp, data, nx, nz, 1, false, 'max');
    for (let k = 0; k < 2; k++) {
      pass(data, tmp, nx, nz, 2, true, 'mean');
      pass(tmp, data, nx, nz, 2, false, 'mean');
    }
    for (let i = 0; i < data.length; i++) if (raw[i]! > data[i]!) data[i] = raw[i]!;
  }

  /** Adds a Gaussian bump (height m, sigma m) centered at (x, z) in bed space. */
  addBump(x: number, z: number, sigma: number, height: number): void {
    if (!(height > 0) || !(sigma > 0)) return;
    const { nx, nz, data } = this;
    const reach = sigma * 3;
    const ix0 = Math.max(0, Math.floor((x - reach - this.x0) / this.dx));
    const ix1 = Math.min(nx - 1, Math.floor((x + reach - this.x0) / this.dx));
    const iz0 = Math.max(0, Math.floor((z - reach - this.z0) / this.dz));
    const iz1 = Math.min(nz - 1, Math.floor((z + reach - this.z0) / this.dz));
    const inv = 1 / (2 * sigma * sigma);
    for (let iz = iz0; iz <= iz1; iz++) {
      const cz = this.z0 + (iz + 0.5) * this.dz - z;
      for (let ix = ix0; ix <= ix1; ix++) {
        const cx = this.x0 + (ix + 0.5) * this.dx - x;
        data[iz * nx + ix]! += height * Math.exp(-(cx * cx + cz * cz) * inv);
      }
    }
    this.any = true;
    this.version++;
  }

  /**
   * PERF6: the first of the four cells sample(x, z) reads (the others are +1, +nx and +nx + 1), so a grid vertex can
   * tell whether its height can have changed.
   */
  cellOf(x: number, z: number): number {
    const { nx, nz } = this;
    let fx = (x - this.x0) / this.dx - 0.5;
    let fz = (z - this.z0) / this.dz - 0.5;
    fx = fx < 0 ? 0 : fx > nx - 1 ? nx - 1 : fx;
    fz = fz < 0 ? 0 : fz > nz - 1 ? nz - 1 : fz;
    return Math.min(nz - 2, Math.floor(fz)) * nx + Math.min(nx - 2, Math.floor(fx));
  }

  /** Bilinear height at (x, z) in bed space, clamped into the field. */
  sample(x: number, z: number): number {
    if (!this.any) return 0;
    const { nx, nz, data } = this;
    let fx = (x - this.x0) / this.dx - 0.5;
    let fz = (z - this.z0) / this.dz - 0.5;
    fx = fx < 0 ? 0 : fx > nx - 1 ? nx - 1 : fx;
    fz = fz < 0 ? 0 : fz > nz - 1 ? nz - 1 : fz;
    const ix = Math.min(nx - 2, Math.floor(fx));
    const iz = Math.min(nz - 2, Math.floor(fz));
    const tx = fx - ix;
    const tz = fz - iz;
    const i = iz * nx + ix;
    const a = data[i]! + (data[i + 1]! - data[i]!) * tx;
    const b = data[i + nx]! + (data[i + nx + 1]! - data[i + nx]!) * tx;
    return a + (b - a) * tz;
  }
}

/** One separable filter pass (rows when `alongX`, else columns): sliding max or box mean of radius r. */
function pass(src: Float32Array, dst: Float32Array, nx: number, nz: number, r: number, alongX: boolean, op: 'max' | 'mean'): void {
  const lines = alongX ? nz : nx;
  const len = alongX ? nx : nz;
  const stride = alongX ? 1 : nx;
  for (let line = 0; line < lines; line++) {
    const base = alongX ? line * nx : line;
    for (let i = 0; i < len; i++) {
      const lo = Math.max(0, i - r);
      const hi = Math.min(len - 1, i + r);
      let acc = 0;
      for (let k = lo; k <= hi; k++) {
        const v = src[base + k * stride]!;
        if (op === 'max') {
          if (v > acc) acc = v;
        } else {
          acc += v;
        }
      }
      // Mean over the full window (outside cells count as 0) so the skirt fades at the field border.
      dst[base + i * stride] = op === 'max' ? acc : acc / (2 * r + 1);
    }
  }
}

/** Pillow height above the mattress top on beds (the bed_double pillows: top 0.76 m on a 0.54 m mattress). */
const PILLOW_RISE = 0.2;

/**
 * BL3 (§38.1): the pillows as two capsules across the pillow area, for the field when the cover goes over them (cover
 * past 1); none for supports without pillows.
 */
export function pillowCapsules(s: BedSupport): FieldCapsule[] {
  const p = s.pillowArea;
  if (p.minZ > p.maxZ || p.minX > p.maxX) return [];
  const r = PILLOW_RISE / 2;
  const depth = p.maxZ - p.minZ;
  const y = s.top + r - 0.02;
  const x0 = p.minX + r;
  const x1 = p.maxX - r;
  const zs = depth > 4 * r ? [p.minZ + r * 1.2, p.maxZ - r * 1.2] : [(p.minZ + p.maxZ) / 2];
  return zs.map((z) => ({ a: [x0, y, z], b: [x1, y, z], radius: r }));
}

/** The far end (bed-space z) of a support's field: the foot edge plus the margin, plus the foot extension on beds. */
export function fieldFootZ(s: BedSupport): number {
  return s.centerZ + s.length / 2 + MARGIN + (s.kind === 'couch' ? 0 : FOOT_EXTENSION);
}
