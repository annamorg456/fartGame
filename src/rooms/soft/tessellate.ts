// Tessellation of soft furniture parts (SPEC §43.8, QR8): the builders model cushions and mattresses as bevelled boxes
// whose tops are a single quad, which cannot dent. Triangles of a soft region are split until no edge is longer than
// the region's edge length; an edge is split for every triangle that shares it (also across UV seams and hard edges,
// found by position), so the surface stays watertight and neighbours take 2- or 3-way splits. Attributes (normals,
// UVs, the AO UVs) are interpolated at the midpoints. Pure: no three.js.

export type Vec3 = [number, number, number];

export interface MeshAttribute {
  name: string;
  array: Float32Array;
  itemSize: number;
  /** Renormalize at midpoints (normals). */
  unit?: boolean;
}

export interface MeshArrays {
  /** xyz per vertex. */
  position: Float32Array;
  /** Other per-vertex attributes (same vertex count). */
  attributes: MeshAttribute[];
  index: Uint32Array;
}

/** Longest allowed edge for a triangle (m), 0 or less = leave it as it is. */
export type EdgeRule = (a: Vec3, b: Vec3, c: Vec3) => number;

const SHIFT = 2 ** 26;
const pairKey = (a: number, b: number): number => (a < b ? a * SHIFT + b : b * SHIFT + a);

class Builder {
  positions: number[];
  attrs: number[][];
  weld: number[];
  private mids = new Map<number, number>();
  private weldMids = new Map<number, number>();
  private nextWeld: number;

  constructor(private readonly src: MeshArrays, weld: number[], weldCount: number) {
    this.positions = Array.from(src.position);
    this.attrs = src.attributes.map((a) => Array.from(a.array));
    this.weld = weld;
    this.nextWeld = weldCount;
  }

  get count(): number {
    return this.positions.length / 3;
  }

  pos(i: number): Vec3 {
    return [this.positions[i * 3]!, this.positions[i * 3 + 1]!, this.positions[i * 3 + 2]!];
  }

  /** The midpoint vertex of edge (i, j), shared by every triangle using the same index pair. */
  mid(i: number, j: number): number {
    const key = pairKey(i, j);
    const hit = this.mids.get(key);
    if (hit !== undefined) return hit;
    const n = this.count;
    for (let k = 0; k < 3; k++) this.positions.push((this.positions[i * 3 + k]! + this.positions[j * 3 + k]!) / 2);
    this.src.attributes.forEach((attr, a) => {
      const data = this.attrs[a]!;
      const size = attr.itemSize;
      const out: number[] = [];
      for (let k = 0; k < size; k++) out.push((data[i * size + k]! + data[j * size + k]!) / 2);
      if (attr.unit) {
        const l = Math.hypot(...out) || 1;
        for (let k = 0; k < size; k++) out[k] = out[k]! / l;
      }
      data.push(...out);
    });
    // Midpoints of the same welded edge (both sides of a seam) share a weld id, so later levels see them as one point.
    const wkey = pairKey(this.weld[i]!, this.weld[j]!);
    let w = this.weldMids.get(wkey);
    if (w === undefined) {
      w = this.nextWeld++;
      this.weldMids.set(wkey, w);
    }
    this.weld.push(w);
    this.mids.set(key, n);
    return n;
  }
}

/** Weld ids by position (quantized to 0.01 mm). */
function weldIds(position: Float32Array): { ids: number[]; count: number } {
  const map = new Map<string, number>();
  const ids: number[] = [];
  const q = (v: number): number => Math.round(v * 1e5);
  for (let i = 0; i < position.length / 3; i++) {
    const key = `${q(position[i * 3]!)},${q(position[i * 3 + 1]!)},${q(position[i * 3 + 2]!)}`;
    let id = map.get(key);
    if (id === undefined) {
      id = map.size;
      map.set(key, id);
    }
    ids.push(id);
  }
  return { ids, count: map.size };
}

const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * Splits the triangles `rule` asks for until their edges are short enough (at most `maxLevels` rounds). Returns new
 * arrays; the first vertices are the input's, in order. `maxTriangles` stops refining when the mesh gets that big.
 */
export function tessellate(mesh: MeshArrays, rule: EdgeRule, maxLevels = 7, maxTriangles = 120_000): MeshArrays {
  const { ids, count } = weldIds(mesh.position);
  const b = new Builder(mesh, ids, count);
  let index = Array.from(mesh.index);
  for (let level = 0; level < maxLevels; level++) {
    const split = new Set<number>();
    for (let t = 0; t < index.length; t += 3) {
      const i0 = index[t]!;
      const i1 = index[t + 1]!;
      const i2 = index[t + 2]!;
      const p0 = b.pos(i0);
      const p1 = b.pos(i1);
      const p2 = b.pos(i2);
      const edge = rule(p0, p1, p2);
      if (!(edge > 0)) continue;
      if (dist(p0, p1) > edge) split.add(pairKey(b.weld[i0]!, b.weld[i1]!));
      if (dist(p1, p2) > edge) split.add(pairKey(b.weld[i1]!, b.weld[i2]!));
      if (dist(p2, p0) > edge) split.add(pairKey(b.weld[i2]!, b.weld[i0]!));
    }
    if (split.size === 0) break;
    const next: number[] = [];
    const has = (i: number, j: number): boolean => split.has(pairKey(b.weld[i]!, b.weld[j]!));
    for (let t = 0; t < index.length; t += 3) {
      let a = index[t]!;
      let c1 = index[t + 1]!;
      let c2 = index[t + 2]!;
      const s = [has(a, c1), has(c1, c2), has(c2, a)];
      const n = s.filter(Boolean).length;
      if (n === 0) {
        next.push(a, c1, c2);
        continue;
      }
      if (n === 3) {
        const m01 = b.mid(a, c1);
        const m12 = b.mid(c1, c2);
        const m20 = b.mid(c2, a);
        next.push(a, m01, m20, m01, c1, m12, m20, m12, c2, m01, m12, m20);
        continue;
      }
      // Rotate (keeping the winding; one turn: (a, c1, c2) → (c1, c2, a)) so that one split is edge (a, c1) and with
      // two splits the unsplit one is (c2, a).
      const rotate = (): void => {
        const tmp = a;
        a = c1;
        c1 = c2;
        c2 = tmp;
      };
      if (n === 1) {
        if (s[1]) rotate();
        else if (s[2]) {
          rotate();
          rotate();
        }
        const m = b.mid(a, c1);
        next.push(a, m, c2, m, c1, c2);
      } else {
        // One turn moves edge (a, c1) to (c2, a); two turns move (c1, c2) there.
        if (!s[0]) rotate();
        else if (!s[1]) {
          rotate();
          rotate();
        }
        const mab = b.mid(a, c1);
        const mbc = b.mid(c1, c2);
        next.push(mab, c1, mbc, a, mab, mbc, a, mbc, c2);
      }
    }
    index = next;
    if (index.length / 3 > maxTriangles) break;
  }
  return {
    position: Float32Array.from(b.positions),
    attributes: mesh.attributes.map((attr, k) => ({ ...attr, array: Float32Array.from(b.attrs[k]!) })),
    index: Uint32Array.from(index),
  };
}
