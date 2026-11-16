// Pattern and print UV mapping (SWIM1, SPEC §40.3): pure 2×3 affine UV matrices, unit-tested in garmentPrints.test.ts.
// A tiled pattern (B8 masks, swim prints, imported images in tile mode) repeats at real-world size: one tile is
// `tileM × scale` metres wide, turned into UV units by the garment's `uvDensity`, rotated by `rotationDeg`. A placed
// print maps a rectangle of `sizeM × scale` metres centred on the slot's print centre (plus an offset) to [0, 1]²;
// outside it the fabric shows. The shader applies the matrix as `p = (dot(row0, (uv, 1)), dot(row1, (uv, 1)))`.
import { clampScale, DEFAULT_UV_DENSITY } from './garmentLook.ts';

/** Rows of a 2×3 affine map: u' = m[0]·u + m[1]·v + m[2]; v' = m[3]·u + m[4]·v + m[5]. */
export type UvMatrix = readonly [number, number, number, number, number, number];

export const IDENTITY_UV: UvMatrix = [1, 0, 0, 0, 1, 0];

export function applyUv(m: UvMatrix, u: number, v: number): [number, number] {
  return [m[0] * u + m[1] * v + m[2], m[3] * u + m[4] * v + m[5]];
}

const density = (uvDensity: number | undefined): number => (uvDensity && uvDensity > 0 ? uvDensity : DEFAULT_UV_DENSITY);
const finiteOr = (v: number, fallback: number): number => (Number.isFinite(v) && v > 0 ? v : fallback);

/** Linear part: scale UV by (1/w, 1/h) after rotating by −θ (so the motif turns by +θ on the garment). */
function linear(widthUv: number, heightUv: number, rotationDeg: number): [number, number, number, number] {
  const t = ((Number.isFinite(rotationDeg) ? rotationDeg : 0) * Math.PI) / 180;
  const c = Math.cos(t), s = Math.sin(t);
  return [c / widthUv, s / widthUv, -s / heightUv, c / heightUv];
}

export interface TileMapping {
  /** Tile width in metres at scale 1. */
  tileM: number;
  /** Tile height / width (images); 1 for square pattern masks. */
  aspect?: number;
  scale: number;
  rotationDeg: number;
  /** UV units per metre of this garment (manifest `slot.uvDensity`). */
  uvDensity?: number;
}

/** UV → tile coordinates (one tile per unit) of a tiled pattern or image. At 0° it is `patternRepeat` on both axes. */
export function tileMatrix(o: TileMapping): UvMatrix {
  const d = density(o.uvDensity);
  const width = Math.max(1e-4, o.tileM) * clampScale(o.scale) * d;
  const height = width * finiteOr(o.aspect ?? 1, 1);
  const [a, b, c, e] = linear(width, height, o.rotationDeg);
  return [a, b, 0, c, e, 0];
}

export interface PrintMapping {
  /** The print's default centre in UV (manifest `slot.swim.printCenter[sex]`; [0.5, 0.5] when missing). */
  center?: readonly [number, number];
  /** UV offset from the centre. */
  offset: readonly [number, number];
  /** Print width in metres at scale 1. */
  sizeM: number;
  /** Print height / width (the image's aspect). */
  aspect: number;
  scale: number;
  rotationDeg: number;
  uvDensity?: number;
}

/** UV → print coordinates: the print covers [0, 1]² and its centre (centre + offset) maps to (0.5, 0.5). */
export function printMatrix(o: PrintMapping): UvMatrix {
  const d = density(o.uvDensity);
  const width = Math.max(1e-4, o.sizeM) * clampScale(o.scale) * d;
  const height = width * finiteOr(o.aspect, 1);
  const [a, b, c, e] = linear(width, height, o.rotationDeg);
  const cx = (o.center?.[0] ?? 0.5) + (o.offset[0] || 0);
  const cy = (o.center?.[1] ?? 0.5) + (o.offset[1] || 0);
  return [a, b, 0.5 - (a * cx + b * cy), c, e, 0.5 - (c * cx + e * cy)];
}

/** Whether a garment UV falls inside the placed print of matrix `m`. */
export function insidePrint(m: UvMatrix, u: number, v: number): boolean {
  const [x, y] = applyUv(m, u, v);
  return x >= 0 && x <= 1 && y >= 0 && y <= 1;
}

/** Size in UV units of `metres` on a garment (for the print position sliders). */
export const metresToUv = (metres: number, uvDensity: number | undefined): number => metres * density(uvDensity);
