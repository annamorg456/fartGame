// The baked cloth cache (SPEC §44.1, BLQ1): one compressed record per 30 Hz frame, 16-bit positions (quantized inside
// the frame's bounds: about 0.05 mm on a bed) and 16-bit octahedral normals, 10 bytes per particle (2 009 particles:
// 20 KB a frame, 6 MB for 10 s). Frames carry a valid flag, so a re-bake from frame f invalidates only f onward and
// the viewport keeps playing the frames before it. Playback blends the two frames around the playhead. Pure.

/** Uint16 values per particle: x, y, z, normal (octahedral u, v). */
export const PARTICLE_U16 = 5;
export const BOUNDS_FLOATS = 6;

const Q = 65535;

/** Octahedral encoding of a unit normal into two 16-bit values written at out[o], out[o + 1]. */
export function encodeNormal(nx: number, ny: number, nz: number, out: Uint16Array, o: number): void {
  const l = Math.abs(nx) + Math.abs(ny) + Math.abs(nz) || 1;
  let u = nx / l;
  let v = ny / l;
  if (nz < 0) {
    const pu = u;
    u = (1 - Math.abs(v)) * (pu >= 0 ? 1 : -1);
    v = (1 - Math.abs(pu)) * (v >= 0 ? 1 : -1);
  }
  out[o] = Math.round((u * 0.5 + 0.5) * Q);
  out[o + 1] = Math.round((v * 0.5 + 0.5) * Q);
}

/** Decodes an octahedral normal into out[o..o+2] (unit length). */
export function decodeNormal(eu: number, ev: number, out: Float32Array, o: number): void {
  const u = (eu / Q) * 2 - 1;
  const v = (ev / Q) * 2 - 1;
  let x = u;
  let y = v;
  const z = 1 - Math.abs(u) - Math.abs(v);
  const t = Math.max(-z, 0);
  x += x >= 0 ? -t : t;
  y += y >= 0 ? -t : t;
  const l = Math.sqrt(x * x + y * y + z * z) || 1;
  out[o] = x / l;
  out[o + 1] = y / l;
  out[o + 2] = z / l;
}

/**
 * Encodes one frame (positions and normals, 3 floats per particle) into `data` at particle offset `o` (in u16) and its
 * bounds into `bounds` at `b`.
 */
export function encodeFrame(positions: ArrayLike<number>, normals: ArrayLike<number>, n: number, data: Uint16Array, o: number,
  bounds: Float32Array, b: number): void {
  let x0 = Infinity;
  let y0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let z1 = -Infinity;
  for (let p = 0; p < n; p++) {
    const x = positions[p * 3]!;
    const y = positions[p * 3 + 1]!;
    const z = positions[p * 3 + 2]!;
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (z < z0) z0 = z;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
    if (z > z1) z1 = z;
  }
  // Float32 bounds, so the decoder sees exactly what the encoder used.
  bounds[b] = x0;
  bounds[b + 1] = y0;
  bounds[b + 2] = z0;
  bounds[b + 3] = Math.max(x1, bounds[b]! + 1e-4);
  bounds[b + 4] = Math.max(y1, bounds[b + 1]! + 1e-4);
  bounds[b + 5] = Math.max(z1, bounds[b + 2]! + 1e-4);
  const ox = bounds[b]!;
  const oy = bounds[b + 1]!;
  const oz = bounds[b + 2]!;
  const sx = Q / (bounds[b + 3]! - ox);
  const sy = Q / (bounds[b + 4]! - oy);
  const sz = Q / (bounds[b + 5]! - oz);
  for (let p = 0; p < n; p++) {
    const k = o + p * PARTICLE_U16;
    data[k] = Math.min(Q, Math.max(0, Math.round((positions[p * 3]! - ox) * sx)));
    data[k + 1] = Math.min(Q, Math.max(0, Math.round((positions[p * 3 + 1]! - oy) * sy)));
    data[k + 2] = Math.min(Q, Math.max(0, Math.round((positions[p * 3 + 2]! - oz) * sz)));
    encodeNormal(normals[p * 3]!, normals[p * 3 + 1]!, normals[p * 3 + 2]!, data, k + 3);
  }
}

export class ClothCache {
  readonly data: Uint16Array;
  readonly bounds: Float32Array;
  readonly valid: Uint8Array;
  private readonly scratchP: Float32Array;
  private readonly scratchN: Float32Array;

  constructor(readonly frames: number, readonly n: number, data?: Uint16Array, bounds?: Float32Array, valid?: Uint8Array) {
    this.data = data ?? new Uint16Array(frames * n * PARTICLE_U16);
    this.bounds = bounds ?? new Float32Array(frames * BOUNDS_FLOATS);
    this.valid = valid ?? new Uint8Array(frames);
    this.scratchP = new Float32Array(n * 3);
    this.scratchN = new Float32Array(n * 3);
  }

  writeFrame(f: number, positions: ArrayLike<number>, normals: ArrayLike<number>): void {
    if (f < 0 || f >= this.frames) return;
    encodeFrame(positions, normals, this.n, this.data, f * this.n * PARTICLE_U16, this.bounds, f * BOUNDS_FLOATS);
    this.valid[f] = 1;
  }

  /** Stores encoded frames start … start + count − 1 (from the bake worker). */
  writeEncoded(start: number, count: number, data: Uint16Array, bounds: Float32Array): void {
    const per = this.n * PARTICLE_U16;
    for (let i = 0; i < count; i++) {
      const f = start + i;
      if (f < 0 || f >= this.frames) continue;
      this.data.set(data.subarray(i * per, (i + 1) * per), f * per);
      this.bounds.set(bounds.subarray(i * BOUNDS_FLOATS, (i + 1) * BOUNDS_FLOATS), f * BOUNDS_FLOATS);
      this.valid[f] = 1;
    }
  }

  isValid(f: number): boolean {
    return f >= 0 && f < this.frames && this.valid[f] === 1;
  }

  /** Frames f onward are stale (a re-bake from f is under way). */
  invalidateFrom(f: number): void {
    this.valid.fill(0, Math.max(0, f));
  }

  /** Valid frames in a row from frame 0. */
  validPrefix(): number {
    let f = 0;
    while (f < this.frames && this.valid[f] === 1) f++;
    return f;
  }

  /** Decodes frame f into positions and normals (3 floats per particle). False when the frame is not baked. */
  readFrame(f: number, positions: Float32Array, normals: Float32Array): boolean {
    if (!this.isValid(f)) return false;
    const { n, data, bounds } = this;
    const b = f * BOUNDS_FLOATS;
    const ox = bounds[b]!;
    const oy = bounds[b + 1]!;
    const oz = bounds[b + 2]!;
    const sx = (bounds[b + 3]! - ox) / Q;
    const sy = (bounds[b + 4]! - oy) / Q;
    const sz = (bounds[b + 5]! - oz) / Q;
    const base = f * n * PARTICLE_U16;
    for (let p = 0; p < n; p++) {
      const k = base + p * PARTICLE_U16;
      positions[p * 3] = ox + data[k]! * sx;
      positions[p * 3 + 1] = oy + data[k + 1]! * sy;
      positions[p * 3 + 2] = oz + data[k + 2]! * sz;
      decodeNormal(data[k + 3]!, data[k + 4]!, normals, p * 3);
    }
    return true;
  }

  /**
   * The cloth at fractional frame `frame` (time × 30): the two frames around it blended (normals renormalized), or
   * the nearer one when only that is baked. False when neither is.
   */
  sample(frame: number, positions: Float32Array, normals: Float32Array): boolean {
    const clamped = Math.min(this.frames - 1, Math.max(0, frame));
    const f0 = Math.floor(clamped);
    const f1 = Math.min(this.frames - 1, f0 + 1);
    const t = clamped - f0;
    const ok0 = this.isValid(f0);
    const ok1 = this.isValid(f1);
    if (!ok0 && !ok1) return false;
    if (!ok1 || t < 1e-4 || f1 === f0) return this.readFrame(ok0 ? f0 : f1, positions, normals);
    if (!ok0) return this.readFrame(f1, positions, normals);
    this.readFrame(f0, positions, normals);
    this.readFrame(f1, this.scratchP, this.scratchN);
    const p1 = this.scratchP;
    const n1 = this.scratchN;
    for (let i = 0; i < this.n * 3; i += 3) {
      positions[i] = positions[i]! + (p1[i]! - positions[i]!) * t;
      positions[i + 1] = positions[i + 1]! + (p1[i + 1]! - positions[i + 1]!) * t;
      positions[i + 2] = positions[i + 2]! + (p1[i + 2]! - positions[i + 2]!) * t;
      const nx = normals[i]! + (n1[i]! - normals[i]!) * t;
      const ny = normals[i + 1]! + (n1[i + 1]! - normals[i + 1]!) * t;
      const nz = normals[i + 2]! + (n1[i + 2]! - normals[i + 2]!) * t;
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      normals[i] = nx / l;
      normals[i + 1] = ny / l;
      normals[i + 2] = nz / l;
    }
    return true;
  }

  /** Bounds of frame f (min x, y, z, max x, y, z) into `out`. */
  frameBounds(f: number, out: number[]): void {
    const b = Math.min(this.frames - 1, Math.max(0, f)) * BOUNDS_FLOATS;
    for (let i = 0; i < BOUNDS_FLOATS; i++) out[i] = this.bounds[b + i]!;
  }

  /** A cache for `frames` frames keeping the shared ones (the timeline got longer or shorter). */
  resized(frames: number): ClothCache {
    if (frames === this.frames) return this;
    const out = new ClothCache(frames, this.n);
    const shared = Math.min(frames, this.frames);
    out.data.set(this.data.subarray(0, shared * this.n * PARTICLE_U16));
    out.bounds.set(this.bounds.subarray(0, shared * BOUNDS_FLOATS));
    out.valid.set(this.valid.subarray(0, shared));
    return out;
  }
}
