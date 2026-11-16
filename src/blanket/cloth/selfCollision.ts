// Cloth self-collision (SPEC §44.1, BLQ1): particles of different parts of the cloth keep `distance` apart (about the
// duvet's thickness), so folds and the turned-back flap never pass through each other. Once per frame a spatial hash
// (dense, Müller-style: cell counts → prefix sums → sorted ids) collects every pair closer than distance + slack,
// skipping grid neighbors (their spacing is the stretch and shear constraints' job); each substep pushes the close
// pairs apart along their line with a little friction. Pure and deterministic (fixed visiting order).

export class SelfCollision {
  pairs: Int32Array;
  pairCount = 0;
  private readonly cellStart: Int32Array;
  private readonly cellEntries: Int32Array;
  private readonly tableSize: number;

  constructor(readonly n: number, readonly nw: number, readonly distance: number) {
    this.tableSize = 2 * n + 1;
    this.cellStart = new Int32Array(this.tableSize + 1);
    this.cellEntries = new Int32Array(n);
    this.pairs = new Int32Array(n * 8);
  }

  private hash(ix: number, iy: number, iz: number): number {
    const h = Math.imul(ix, 92837111) ^ Math.imul(iy, 689287499) ^ Math.imul(iz, 283923481);
    return Math.abs(h) % this.tableSize;
  }

  /** Collects the candidate pairs of this frame from the positions `x`. */
  buildPairs(x: Float64Array, slack: number): void {
    const spacing = this.distance + slack;
    const inv = 1 / spacing;
    const { cellStart, cellEntries, n, nw } = this;
    cellStart.fill(0);
    for (let p = 0; p < n; p++) {
      const h = this.hash(Math.floor(x[p * 3]! * inv), Math.floor(x[p * 3 + 1]! * inv), Math.floor(x[p * 3 + 2]! * inv));
      cellStart[h] = cellStart[h]! + 1;
    }
    let start = 0;
    for (let c = 0; c < this.tableSize; c++) {
      start += cellStart[c]!;
      cellStart[c] = start;
    }
    cellStart[this.tableSize] = start;
    for (let p = 0; p < n; p++) {
      const h = this.hash(Math.floor(x[p * 3]! * inv), Math.floor(x[p * 3 + 1]! * inv), Math.floor(x[p * 3 + 2]! * inv));
      cellStart[h] = cellStart[h]! - 1;
      cellEntries[cellStart[h]!] = p;
    }
    const row = nw + 1;
    const max2 = spacing * spacing;
    let count = 0;
    for (let p = 0; p < n; p++) {
      const px = x[p * 3]!;
      const py = x[p * 3 + 1]!;
      const pz = x[p * 3 + 2]!;
      const ix = Math.floor(px * inv);
      const iy = Math.floor(py * inv);
      const iz = Math.floor(pz * inv);
      const ip = Math.floor(p / row);
      const jp = p - ip * row;
      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          for (let oz = -1; oz <= 1; oz++) {
            const h = this.hash(ix + ox, iy + oy, iz + oz);
            for (let e = cellStart[h]!; e < cellStart[h + 1]!; e++) {
              const q = cellEntries[e]!;
              if (q <= p) continue;
              const iq = Math.floor(q / row);
              const jq = q - iq * row;
              if (Math.abs(iq - ip) <= 1 && Math.abs(jq - jp) <= 1) continue;
              const dx = x[q * 3]! - px;
              const dy = x[q * 3 + 1]! - py;
              const dz = x[q * 3 + 2]! - pz;
              if (dx * dx + dy * dy + dz * dz > max2) continue;
              if (count * 2 + 2 > this.pairs.length) {
                const grown = new Int32Array(this.pairs.length * 2);
                grown.set(this.pairs);
                this.pairs = grown;
              }
              this.pairs[count * 2] = p;
              this.pairs[count * 2 + 1] = q;
              count++;
            }
          }
        }
      }
    }
    this.pairCount = count;
  }

  /** Pushes this frame's close pairs apart (`px` = substep-start positions for friction, `w` = inverse masses). */
  solve(x: Float64Array, px: Float64Array, w: Float64Array, mu: number): void {
    const d = this.distance;
    const d2 = d * d;
    const pairs = this.pairs;
    for (let k = 0; k < this.pairCount; k++) {
      const p = pairs[k * 2]!;
      const q = pairs[k * 2 + 1]!;
      const wp = w[p]!;
      const wq = w[q]!;
      const ws = wp + wq;
      if (ws <= 0) continue;
      const a = p * 3;
      const b = q * 3;
      let dx = x[b]! - x[a]!;
      let dy = x[b + 1]! - x[a + 1]!;
      let dz = x[b + 2]! - x[a + 2]!;
      const dd = dx * dx + dy * dy + dz * dz;
      if (dd >= d2 || dd < 1e-14) continue;
      const len = Math.sqrt(dd);
      dx /= len;
      dy /= len;
      dz /= len;
      const push = d - len;
      const sp = (push * wp) / ws;
      const sq = (push * wq) / ws;
      x[a] = x[a]! - dx * sp;
      x[a + 1] = x[a + 1]! - dy * sp;
      x[a + 2] = x[a + 2]! - dz * sp;
      x[b] = x[b]! + dx * sq;
      x[b + 1] = x[b + 1]! + dy * sq;
      x[b + 2] = x[b + 2]! + dz * sq;
      if (mu <= 0) continue;
      // Friction: damp the pair's relative tangential motion over the substep.
      const rx = x[b]! - px[b]! - (x[a]! - px[a]!);
      const ry = x[b + 1]! - px[b + 1]! - (x[a + 1]! - px[a + 1]!);
      const rz = x[b + 2]! - px[b + 2]! - (x[a + 2]! - px[a + 2]!);
      const rn = rx * dx + ry * dy + rz * dz;
      const tx = rx - rn * dx;
      const ty = ry - rn * dy;
      const tz = rz - rn * dz;
      const tl = Math.sqrt(tx * tx + ty * ty + tz * tz);
      if (tl < 1e-12) continue;
      const f = tl <= mu * push ? 1 : (mu * push) / tl;
      const fp = (f * wp) / ws;
      const fq = (f * wq) / ws;
      x[a] = x[a]! + tx * fp;
      x[a + 1] = x[a + 1]! + ty * fp;
      x[a + 2] = x[a + 2]! + tz * fp;
      x[b] = x[b]! - tx * fq;
      x[b + 1] = x[b + 1]! - ty * fq;
      x[b + 2] = x[b + 2]! - tz * fq;
    }
  }
}
