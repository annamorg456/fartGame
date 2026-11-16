// Incremental blanket updates (PERF6, SPEC §45.6): the parametric blanket refills only the grid points whose
// heightfield cells changed (the same math as a full fill, so the result is identical), and the body signature that
// decides when the field is rebuilt lives in pooled buffers instead of fresh arrays every frame. Pure: no three.js.
import { type FieldCapsule, MAX_FIELD_CAPSULES } from './heightfield.ts';

/** A fart bump's numbers (bed space), as the signature reads them. */
interface BumpLike {
  x: number;
  z: number;
  sigma: number;
  height: number;
}

/**
 * Marks in `bases` (one byte per field cell) every cell whose bilinear 2 × 2 block (itself, +1, +nx, +nx + 1) holds a
 * value that differs between `data` and `prev`: a grid point sampling from such a base cell can move. True when any
 * cell changed.
 */
export function changedBases(data: Float32Array, prev: Float32Array, nx: number, nz: number, bases: Uint8Array): boolean {
  bases.fill(0);
  let any = false;
  for (let i = 0; i < data.length; i++) {
    if (data[i] === prev[i]) continue;
    any = true;
    const ix = i % nx;
    const iz = (i - ix) / nx;
    // The base cells whose block contains cell i: (ix − 1 … ix) × (iz − 1 … iz), clamped like Heightfield.cellOf.
    for (let dz = -1; dz <= 0; dz++) {
      const bz = Math.min(nz - 2, Math.max(0, iz + dz));
      for (let dx = -1; dx <= 0; dx++) {
        const bx = Math.min(nx - 2, Math.max(0, ix + dx));
        bases[bz * nx + bx] = 1;
      }
    }
  }
  return any;
}

/** First and last marked index and the count of a dirty mask (-1, -1, 0 when clean). */
export interface DirtyRange {
  min: number;
  max: number;
  count: number;
}

/**
 * Marks in `out` (one byte per grid vertex) the vertices whose field cells (`cells`: two per vertex, the second −1
 * when unused) touch a marked base cell.
 */
export function dirtyVertices(cells: Int32Array, bases: Uint8Array, out: Uint8Array): DirtyRange {
  let min = -1;
  let max = -1;
  let count = 0;
  for (let v = 0; v < out.length; v++) {
    const a = cells[v * 2]!;
    const b = cells[v * 2 + 1]!;
    const dirty = (a >= 0 && bases[a] === 1) || (b >= 0 && bases[b] === 1);
    out[v] = dirty ? 1 : 0;
    if (!dirty) continue;
    if (min < 0) min = v;
    max = v;
    count++;
  }
  return { min, max, count };
}

/**
 * `src` grown by one vertex along and across (the 4-neighbourhood plus itself) on an (na + 1) × (nw + 1) grid, into
 * `out`: the vertices whose normals and fold occlusion read a changed position.
 */
export function dilateGrid(src: Uint8Array, na: number, nw: number, out: Uint8Array): DirtyRange {
  const row = nw + 1;
  let min = -1;
  let max = -1;
  let count = 0;
  for (let i = 0; i <= na; i++) {
    for (let j = 0; j <= nw; j++) {
      const v = i * row + j;
      const on = src[v] === 1
        || (i > 0 && src[v - row] === 1) || (i < na && src[v + row] === 1)
        || (j > 0 && src[v - 1] === 1) || (j < nw && src[v + 1] === 1);
      out[v] = on ? 1 : 0;
      if (!on) continue;
      if (min < 0) min = v;
      max = v;
      count++;
    }
  }
  return { min, max, count };
}

/**
 * The numbers the blanket's field depends on (body capsules, fart bumps, pillows, bodies on top) in a reusable
 * buffer: the same values, in the same order, as the arrays it replaces.
 */
export class BodySignature {
  private values = new Float64Array(256);
  length = 0;

  /** Rewrites the signature of a field build. */
  write(capsules: readonly FieldCapsule[], bumps: readonly BumpLike[], pillows: number, above: readonly FieldCapsule[]): void {
    this.length = 0;
    this.part(capsules, bumps);
    this.push(pillows);
    this.part(above, []);
  }

  /** Same length and every value within `tolerance` of `other` (BL1's 1e-5; the editor's PERF6 2 mm). */
  same(other: BodySignature, tolerance: number): boolean {
    if (this.length !== other.length) return false;
    const a = this.values;
    const b = other.values;
    for (let i = 0; i < this.length; i++) if (Math.abs(a[i]! - b[i]!) > tolerance) return false;
    return true;
  }

  copyFrom(other: BodySignature): void {
    if (this.values.length < other.length) this.values = new Float64Array(other.values.length);
    this.values.set(other.values.subarray(0, other.length));
    this.length = other.length;
  }

  private part(capsules: readonly FieldCapsule[], bumps: readonly BumpLike[]): void {
    const n = Math.min(capsules.length, MAX_FIELD_CAPSULES);
    this.reserve(n * 8 + bumps.length * 4 + 2);
    const out = this.values;
    let o = this.length;
    for (let k = 0; k < n; k++) {
      const c = capsules[k]!;
      out[o++] = c.a[0];
      out[o++] = c.a[1];
      out[o++] = c.a[2];
      out[o++] = c.b[0];
      out[o++] = c.b[1];
      out[o++] = c.b[2];
      out[o++] = c.radius;
      out[o++] = c.weight ?? 1;
    }
    for (const b of bumps) {
      out[o++] = b.x;
      out[o++] = b.z;
      out[o++] = b.sigma;
      out[o++] = b.height;
    }
    out[o++] = capsules.length;
    out[o++] = bumps.length;
    this.length = o;
  }

  private push(value: number): void {
    this.reserve(1);
    this.values[this.length++] = value;
  }

  private reserve(extra: number): void {
    if (this.length + extra <= this.values.length) return;
    const grown = new Float64Array(Math.max(this.values.length * 2, this.length + extra));
    grown.set(this.values.subarray(0, this.length));
    this.values = grown;
  }
}
