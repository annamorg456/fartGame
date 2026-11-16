// Draws the baked cloth on the blanket's render grid (SPEC §44.1, BLQ1): the simulated particle grid (40 × 48
// segments) is resampled onto the BL1 mesh (96 × 64 segments, same cloth coordinates and UVs) with separable
// Catmull-Rom splines, so folds stay round between particles. Normals use the same weights, then renormalize. Pure.

interface Taps {
  index: Int32Array;
  weight: Float64Array;
}

function taps(src: number, dst: number): Taps {
  const index = new Int32Array((dst + 1) * 4);
  const weight = new Float64Array((dst + 1) * 4);
  for (let i = 0; i <= dst; i++) {
    const u = (i / dst) * src;
    const i1 = Math.min(src - 1, Math.floor(u));
    const t = u - i1;
    const t2 = t * t;
    const t3 = t2 * t;
    const w = [-0.5 * t3 + t2 - 0.5 * t, 1.5 * t3 - 2.5 * t2 + 1, -1.5 * t3 + 2 * t2 + 0.5 * t, 0.5 * t3 - 0.5 * t2];
    // Ghost points past the hems continue the hem segment linearly (P₋₁ = 2P₀ − P₁), so flat cloth stays exact.
    if (i1 - 1 < 0) {
      w[1] = w[1]! + 2 * w[0]!;
      w[2] = w[2]! - w[0]!;
      w[0] = 0;
    }
    if (i1 + 2 > src) {
      w[2] = w[2]! + 2 * w[3]!;
      w[1] = w[1]! - w[3]!;
      w[3] = 0;
    }
    for (let k = 0; k < 4; k++) {
      index[i * 4 + k] = Math.min(src, Math.max(0, i1 - 1 + k));
      weight[i * 4 + k] = w[k]!;
    }
  }
  return { index, weight };
}

export class GridUpsampler {
  private readonly rows: Taps;
  private readonly cols: Taps;
  private readonly temp: Float64Array;

  constructor(readonly srcNa: number, readonly srcNw: number, readonly dstNa: number, readonly dstNw: number) {
    this.rows = taps(srcNa, dstNa);
    this.cols = taps(srcNw, dstNw);
    this.temp = new Float64Array((srcNw + 1) * 3);
  }

  /** Resamples `src` ((srcNa+1)·(srcNw+1)·3 floats) into `dst`; `normalize` makes every output vector unit length. */
  apply(src: Float32Array, dst: Float32Array, normalize = false): void {
    const sRow = this.srcNw + 1;
    const dRow = this.dstNw + 1;
    const { rows, cols, temp } = this;
    for (let i = 0; i <= this.dstNa; i++) {
      temp.fill(0);
      for (let k = 0; k < 4; k++) {
        const w = rows.weight[i * 4 + k]!;
        if (w === 0) continue;
        const base = rows.index[i * 4 + k]! * sRow * 3;
        for (let c = 0; c < sRow * 3; c++) temp[c] = temp[c]! + src[base + c]! * w;
      }
      for (let j = 0; j <= this.dstNw; j++) {
        let x = 0;
        let y = 0;
        let z = 0;
        for (let m = 0; m < 4; m++) {
          const w = cols.weight[j * 4 + m]!;
          const c = cols.index[j * 4 + m]! * 3;
          x += temp[c]! * w;
          y += temp[c + 1]! * w;
          z += temp[c + 2]! * w;
        }
        if (normalize) {
          const l = Math.sqrt(x * x + y * y + z * z) || 1;
          x /= l;
          y /= l;
          z /= l;
        }
        const o = (i * dRow + j) * 3;
        dst[o] = x;
        dst[o + 1] = y;
        dst[o + 2] = z;
      }
    }
  }
}
