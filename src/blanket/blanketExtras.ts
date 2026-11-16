// The duvet's extras (SPEC §44.2, BLQ2): fold occlusion from the cloth's curvature (vertex colors), the hem binding (a
// rolled edge with thickness around the whole cloth) and the optional top sheet (a thin second layer under the duvet
// that folds back over its head hem). All follow the blanket grid every time it changes. three.js only, no React.
import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Mesh, MeshPhysicalMaterial, type Material,
} from 'three';

/**
 * Fold occlusion per grid vertex into `colors` (rgb): valleys between folds (the neighbours' mean above the surface)
 * and layers stacked close over each other get darker, up to `amount`. Pure. PERF6: the four neighbour taps are
 * inlined with Math.sqrt (no Math.hypot, no closure per vertex: 8.7 → ~0.6 ms on the 97 × 65 grid); `mask` (one byte
 * per vertex) limits the pass to the vertices whose inputs changed.
 */
export function foldOcclusion(positions: ArrayLike<number>, normals: ArrayLike<number>, na: number, nw: number, amount: number,
  colors: Float32Array, mask?: Uint8Array): void {
  const row = nw + 1;
  for (let i = 0; i <= na; i++) {
    for (let j = 0; j <= nw; j++) {
      const p = i * row + j;
      if (mask && mask[p] === 0) continue;
      const px = positions[p * 3]!;
      const py = positions[p * 3 + 1]!;
      const pz = positions[p * 3 + 2]!;
      let sx = 0;
      let sy = 0;
      let sz = 0;
      let c = 0;
      let spacing = 0;
      // Neighbours in the original order: previous row, next row, previous column, next column.
      for (let n = 0; n < 4; n++) {
        let q: number;
        if (n === 0) {
          if (i === 0) continue;
          q = p - row;
        } else if (n === 1) {
          if (i === na) continue;
          q = p + row;
        } else if (n === 2) {
          if (j === 0) continue;
          q = p - 1;
        } else {
          if (j === nw) continue;
          q = p + 1;
        }
        const qx = positions[q * 3]!;
        const qy = positions[q * 3 + 1]!;
        const qz = positions[q * 3 + 2]!;
        sx += qx;
        sy += qy;
        sz += qz;
        const dx = qx - px;
        const dy = qy - py;
        const dz = qz - pz;
        spacing += Math.sqrt(dx * dx + dy * dy + dz * dz);
        c++;
      }
      const h = Math.max(1e-4, spacing / Math.max(1, c));
      // Laplacian along the normal over the spacing²: positive in valleys.
      const lx = sx / c - px;
      const ly = sy / c - py;
      const lz = sz / c - pz;
      const k = (lx * normals[p * 3]! + ly * normals[p * 3 + 1]! + lz * normals[p * 3 + 2]!) / (h * h);
      const valley = Math.min(1, Math.max(0, k * 0.06));
      const v = 1 - amount * valley;
      colors[p * 3] = v;
      colors[p * 3 + 1] = v;
      colors[p * 3 + 2] = v;
    }
  }
}

/** The perimeter of an (na + 1) × (nw + 1) grid as vertex indices, closed (head hem, left hem, foot hem, right hem). */
export function perimeter(na: number, nw: number): number[] {
  const row = nw + 1;
  const out: number[] = [];
  for (let j = 0; j < nw; j++) out.push(j);
  for (let i = 0; i < na; i++) out.push(i * row + nw);
  for (let j = nw; j > 0; j--) out.push(na * row + j);
  for (let i = na; i > 0; i--) out.push(i * row);
  return out;
}

const RING = 6;
/** PERF6: the ring's angles, computed once (the same values the per-vertex cos/sin gave). */
const RING_COS = Array.from({ length: RING }, (_, q) => Math.cos((q / RING) * Math.PI * 2));
const RING_SIN = Array.from({ length: RING }, (_, q) => Math.sin((q / RING) * Math.PI * 2));

/** The hem binding: a tube of `radius` around the cloth's edge, slightly inside it. */
export class HemBinding {
  readonly mesh: Mesh;
  private readonly loop: Int32Array;
  private readonly positions: Float32Array;
  private readonly normals: Float32Array;
  radius = 0.016;

  constructor(na: number, nw: number, material: Material) {
    this.loop = Int32Array.from(perimeter(na, nw));
    const n = this.loop.length;
    this.positions = new Float32Array(n * RING * 3);
    this.normals = new Float32Array(n * RING * 3);
    const uvs = new Float32Array(n * RING * 2);
    const colors = new Float32Array(n * RING * 3).fill(0.82);
    const index: number[] = [];
    for (let k = 0; k < n; k++) {
      const k1 = (k + 1) % n;
      for (let r = 0; r < RING; r++) {
        const r1 = (r + 1) % RING;
        index.push(k * RING + r, k1 * RING + r, k * RING + r1, k1 * RING + r, k1 * RING + r1, k * RING + r1);
        uvs[(k * RING + r) * 2] = k * 0.028;
        uvs[(k * RING + r) * 2 + 1] = r * 0.01;
      }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(this.positions, 3).setUsage(DynamicDrawUsage));
    geometry.setAttribute('normal', new BufferAttribute(this.normals, 3).setUsage(DynamicDrawUsage));
    geometry.setAttribute('uv', new BufferAttribute(uvs, 2));
    geometry.setAttribute('color', new BufferAttribute(colors, 3));
    geometry.setIndex(index);
    this.mesh = new Mesh(geometry, material);
    this.mesh.name = 'blanket-hem';
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
  }

  /** Rebuilds the tube from the grid (positions and normals, 3 floats per vertex). */
  update(positions: ArrayLike<number>, normals: ArrayLike<number>): void {
    const loop = this.loop;
    const n = loop.length;
    const r = this.radius;
    for (let k = 0; k < n; k++) {
      const p = loop[k]! * 3;
      const a = loop[(k + n - 1) % n]! * 3;
      const b = loop[(k + 1) % n]! * 3;
      let tx = positions[b]! - positions[a]!;
      let ty = positions[b + 1]! - positions[a + 1]!;
      let tz = positions[b + 2]! - positions[a + 2]!;
      const tl = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
      tx /= tl;
      ty /= tl;
      tz /= tl;
      let nx = normals[p]!;
      let ny = normals[p + 1]!;
      let nz = normals[p + 2]!;
      const d = nx * tx + ny * ty + nz * tz;
      nx -= d * tx;
      ny -= d * ty;
      nz -= d * tz;
      const nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      nx /= nl;
      ny /= nl;
      nz /= nl;
      // Binormal t × n: across the edge, pointing into the cloth (the loop's direction around the grid).
      const bx = ty * nz - tz * ny;
      const by = tz * nx - tx * nz;
      const bz = tx * ny - ty * nx;
      // Center a little inside the edge so the tube wraps it.
      const cx = positions[p]! + bx * r * 0.4;
      const cy = positions[p + 1]! + by * r * 0.4;
      const cz = positions[p + 2]! + bz * r * 0.4;
      for (let q = 0; q < RING; q++) {
        const c = RING_COS[q]!;
        const s = RING_SIN[q]!;
        const o = (k * RING + q) * 3;
        const ox = c * nx + s * bx;
        const oy = c * ny + s * by;
        const oz = c * nz + s * bz;
        this.positions[o] = cx + ox * r;
        this.positions[o + 1] = cy + oy * r;
        this.positions[o + 2] = cz + oz * r;
        this.normals[o] = ox;
        this.normals[o + 1] = oy;
        this.normals[o + 2] = oz;
      }
    }
    const g = this.mesh.geometry;
    (g.getAttribute('position') as BufferAttribute).needsUpdate = true;
    (g.getAttribute('normal') as BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
  }
}

/** How far the top sheet folds back over the duvet's head hem (m), and how far under the duvet it is drawn. */
const SHEET_BAND = 0.2;
const SHEET_UNDER = 0.3;

/**
 * The top sheet: the duvet's grid a little under it, longer at the head by SHEET_BAND, which folds back over the head
 * hem onto the duvet (the white band of a made bed). Only SHEET_UNDER of it is drawn under the duvet (the rest would
 * only poke through where the duvet folds tightly); its normals follow the duvet's (double-sided shading flips them).
 */
export class SheetLayer {
  readonly mesh: Mesh;
  readonly material: MeshPhysicalMaterial;
  private readonly positions: Float32Array;
  private readonly normals: Float32Array;

  constructor(readonly na: number, readonly nw: number, index: BufferAttribute, uvs: BufferAttribute) {
    const count = (na + 1) * (nw + 1);
    this.positions = new Float32Array(count * 3);
    this.normals = new Float32Array(count * 3);
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(this.positions, 3).setUsage(DynamicDrawUsage));
    geometry.setAttribute('normal', new BufferAttribute(this.normals, 3).setUsage(DynamicDrawUsage));
    geometry.setAttribute('uv', uvs);
    geometry.setIndex(index);
    this.material = new MeshPhysicalMaterial({
      color: new Color('#f4f2ec'), roughness: 0.9, metalness: 0, side: DoubleSide, sheen: 0.25, sheenRoughness: 0.6,
      sheenColor: new Color('#ffffff'),
    });
    this.material.name = 'blanket-sheet';
    this.mesh = new Mesh(geometry, this.material);
    this.mesh.name = 'blanket-sheet';
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
  }

  /** Rebuilds the sheet from the duvet grid; `length` is the cloth length (m), `gap` the sheet's distance from it. */
  update(positions: ArrayLike<number>, normals: ArrayLike<number>, length: number, gap: number): void {
    const { na, nw } = this;
    const row = nw + 1;
    const total = length + SHEET_BAND;
    for (let i = 0; i <= na; i++) {
      // Sheet coordinate from its own head hem: the first SHEET_BAND lies folded on top of the duvet, mirrored.
      const s = Math.min(SHEET_UNDER, (i / na) * total - SHEET_BAND);
      const along = Math.abs(s);
      const u = Math.min(na, (along / length) * na);
      const i0 = Math.min(na - 1, Math.floor(u));
      const f = u - i0;
      const side = s < 0 ? 1 : -1;
      for (let j = 0; j <= nw; j++) {
        const a = (i0 * row + j) * 3;
        const b = a + row * 3;
        const o = (i * row + j) * 3;
        for (let e = 0; e < 3; e++) {
          const n = normals[a + e]! + (normals[b + e]! - normals[a + e]!) * f;
          this.normals[o + e] = n;
          this.positions[o + e] = positions[a + e]! + (positions[b + e]! - positions[a + e]!) * f + n * gap * side;
        }
      }
    }
    const g = this.mesh.geometry;
    (g.getAttribute('position') as BufferAttribute).needsUpdate = true;
    (g.getAttribute('normal') as BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
