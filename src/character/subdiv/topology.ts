// Cage topology for subdivision (SMOOTH1, SPEC §5.9). glTF meshes are triangle lists with vertices split along UV
// seams and mask-cell borders; Catmull-Clark needs the welded polygon cage. Vertices are welded by rest position, and
// consecutive triangle pairs that share an edge (how a quad is triangulated on export) become quads again when both
// triangles carry the same face key (the mask cell), so every child face still belongs to exactly one cell.
// Pure: no three.js, used by the runtime and the pipeline report.

export interface CageInput {
  /** Rest positions, xyz per input vertex. */
  positions: ArrayLike<number>;
  /** Triangle list of input vertex ids. */
  index: ArrayLike<number>;
  /** Per input vertex face key (e.g. the mask cell); only triangles with equal keys pair into quads. */
  vertexKeys?: ArrayLike<number>;
  /** UVs (2 per input vertex): welded edges whose UVs differ are seams (crease `seamSharpness`). */
  uvs?: ArrayLike<number>;
  /** Sharpness of UV-seam edges (garment seams; 0 = smooth). */
  seamSharpness?: number;
  /** Dihedral angle (degrees) from which an edge creases (feature edges: lip line, nails, hems); 0 = off. */
  featureAngle?: number;
  /** Sharpness of an edge 30° past `featureAngle` (scaled linearly from 0 at the angle). */
  featureSharpness?: number;
  /** CLOTH2: per input vertex crease tag (`_crease`): an edge whose two ends are tagged gets the smaller value. */
  crease?: ArrayLike<number>;
}

/** A polygon mesh level: faces as CSR lists of vertex ids, plus face-varying weights over the base face corners. */
export interface PolyLevel {
  vertexCount: number;
  /** Face f has corners faceStart[f] .. faceStart[f+1]-1. */
  faceStart: Int32Array;
  faceVerts: Int32Array;
  /** Base (level-0) face of every face. */
  baseFace: Int32Array;
  /** Per corner: 4 weights over the base face's corners (face-varying data such as UVs interpolate with them). */
  cornerW: Float32Array;
  /** Edge sharpness by edge key (only edges with sharpness > 0; boundaries are always sharp). */
  sharp: Map<number, number>;
}

export interface Cage {
  /** Input vertex → welded cage vertex. */
  weld: Int32Array;
  /** Cage vertex → one input vertex (its deformed position stands for the cage vertex). */
  rep: Int32Array;
  /** Base face corners as input vertex ids (face-varying sources), aligned with level0.faceVerts. */
  cornerInput: Int32Array;
  level0: PolyLevel;
  /** Rest positions of the cage vertices (xyz). */
  rest: Float32Array;
}

export const edgeKey = (a: number, b: number): number => (a < b ? a * 1048576 + b : b * 1048576 + a);

/** Welds, pairs triangles into quads and tags crease edges. */
export function buildCage(input: CageInput): Cage {
  const count = Math.floor(input.positions.length / 3);
  const weld = new Int32Array(count);
  const lookup = new Map<string, number>();
  const reps: number[] = [];
  const p = input.positions;
  for (let v = 0; v < count; v++) {
    const key = `${Math.round(p[v * 3]! * 1e6)},${Math.round(p[v * 3 + 1]! * 1e6)},${Math.round(p[v * 3 + 2]! * 1e6)}`;
    let id = lookup.get(key);
    if (id === undefined) {
      id = reps.length;
      lookup.set(key, id);
      reps.push(v);
    }
    weld[v] = id;
  }
  const rep = Int32Array.from(reps);
  const rest = new Float32Array(rep.length * 3);
  for (let c = 0; c < rep.length; c++) for (let k = 0; k < 3; k++) rest[c * 3 + k] = p[rep[c]! * 3 + k]!;

  const index = input.index;
  const triCount = Math.floor(index.length / 3);
  const keys = input.vertexKeys;
  const faceStart: number[] = [0];
  const faceVerts: number[] = [];
  const cornerInput: number[] = [];
  const tri = (t: number, k: number): number => index[t * 3 + k]!;
  const degenerate = (t: number): boolean => {
    const a = weld[tri(t, 0)]!, b = weld[tri(t, 1)]!, c = weld[tri(t, 2)]!;
    return a === b || b === c || a === c;
  };
  const pushFace = (inputs: number[]): void => {
    for (const v of inputs) {
      faceVerts.push(weld[v]!);
      cornerInput.push(v);
    }
    faceStart.push(faceVerts.length);
  };
  // Pass 1: consecutive pairs (how exporters triangulate quads). Pass 2: leftover triangles pair with a leftover
  // neighbour across an edge (the flattest such quad wins).
  const partner = new Int32Array(triCount).fill(-1);
  const quads = new Map<number, number[]>();
  for (let t = 0; t + 1 < triCount; t++) {
    if (partner[t] !== -1 || degenerate(t) || degenerate(t + 1)) continue;
    const quad = pairQuad(t, t + 1);
    if (!quad) continue;
    partner[t] = t + 1;
    partner[t + 1] = t;
    quads.set(t, quad);
  }
  const lone = new Map<number, number[]>();
  for (let t = 0; t < triCount; t++) {
    if (partner[t] !== -1 || degenerate(t)) continue;
    for (let k = 0; k < 3; k++) {
      const key = edgeKey(weld[tri(t, k)]!, weld[tri(t, (k + 1) % 3)]!);
      const list = lone.get(key);
      if (list) list.push(t);
      else lone.set(key, [t]);
    }
  }
  for (let t = 0; t < triCount; t++) {
    if (partner[t] !== -1 || degenerate(t)) continue;
    let best: { other: number; quad: number[]; score: number } | null = null;
    for (let k = 0; k < 3; k++) {
      for (const other of lone.get(edgeKey(weld[tri(t, k)]!, weld[tri(t, (k + 1) % 3)]!)) ?? []) {
        if (other === t || partner[other] !== -1) continue;
        const quad = pairQuad(t, other);
        const score = quad ? flatness(t, other) : -2;
        if (quad && (!best || score > best.score)) best = { other, quad, score };
      }
    }
    if (!best) continue;
    partner[t] = best.other;
    partner[best.other] = t;
    quads.set(Math.min(t, best.other), best.other < t ? pairQuad(best.other, t)! : best.quad);
  }
  for (let t = 0; t < triCount; t++) {
    if (degenerate(t)) continue;
    const quad = quads.get(t);
    if (quad) pushFace(quad);
    else if (partner[t] === -1) pushFace([tri(t, 0), tri(t, 1), tri(t, 2)]);
  }

  function pairQuad(t1: number, t2: number): number[] | null {
    if (keys && (keys[tri(t1, 0)] !== keys[tri(t2, 0)])) return null;
    const a = [tri(t1, 0), tri(t1, 1), tri(t1, 2)];
    const b = [tri(t2, 0), tri(t2, 1), tri(t2, 2)];
    for (let i = 0; i < 3; i++) {
      const u = weld[a[i]!]!, v = weld[a[(i + 1) % 3]!]!;
      // The shared edge runs u→v in the first triangle and v→u in the second (same winding).
      for (let j = 0; j < 3; j++) {
        if (weld[b[j]!] === v && weld[b[(j + 1) % 3]!] === u) {
          const w = b[(j + 2) % 3]!;
          const ww = weld[w]!;
          if (ww === weld[a[(i + 2) % 3]!]) return null;
          if (flatness(t1, t2) < 0.2) return null; // a fold, not a quad
          // Cycle a[i+1] → a[i+2] → a[i] → w (the opposite vertex of the second triangle between u and v).
          return [a[(i + 1) % 3]!, a[(i + 2) % 3]!, a[i]!, w];
        }
      }
    }
    return null;
  }

  /** Cosine between the two triangle normals. */
  function flatness(t1: number, t2: number): number {
    const n1 = triNormal(tri(t1, 0), tri(t1, 1), tri(t1, 2));
    const n2 = triNormal(tri(t2, 0), tri(t2, 1), tri(t2, 2));
    return n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2];
  }

  function triNormal(i: number, j: number, k: number): [number, number, number] {
    const ax = p[j * 3]! - p[i * 3]!, ay = p[j * 3 + 1]! - p[i * 3 + 1]!, az = p[j * 3 + 2]! - p[i * 3 + 2]!;
    const bx = p[k * 3]! - p[i * 3]!, by = p[k * 3 + 1]! - p[i * 3 + 1]!, bz = p[k * 3 + 2]! - p[i * 3 + 2]!;
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    const l = Math.hypot(nx, ny, nz) || 1;
    return [nx / l, ny / l, nz / l];
  }

  const fs = Int32Array.from(faceStart);
  const fv = Int32Array.from(faceVerts);
  const ci = Int32Array.from(cornerInput);
  const faceCount = fs.length - 1;
  const baseFace = new Int32Array(faceCount);
  const cornerW = new Float32Array(fv.length * 4);
  for (let f = 0; f < faceCount; f++) {
    baseFace[f] = f;
    for (let c = fs[f]!, k = 0; c < fs[f + 1]!; c++, k++) cornerW[c * 4 + k] = 1;
  }
  const sharp = creaseEdges(input, fs, fv, ci, rest);
  return { weld, rep, cornerInput: ci, rest, level0: { vertexCount: rep.length, faceStart: fs, faceVerts: fv, baseFace, cornerW, sharp } };
}

/** UV seams, dihedral feature edges and tagged creases (boundaries need no tag: they are always sharp). */
function creaseEdges(input: CageInput, fs: Int32Array, fv: Int32Array, ci: Int32Array, rest: Float32Array): Map<number, number> {
  const sharp = new Map<number, number>();
  const seam = input.seamSharpness ?? 0;
  const angle = input.featureAngle ?? 0;
  const tags = input.crease;
  if ((seam <= 0 || !input.uvs) && angle <= 0 && !tags) return sharp;
  const faceCount = fs.length - 1;
  const normals = new Float32Array(faceCount * 3);
  for (let f = 0; f < faceCount; f++) {
    let nx = 0, ny = 0, nz = 0;
    const s = fs[f]!, n = fs[f + 1]! - s;
    for (let k = 0; k < n; k++) {
      const a = fv[s + k]! * 3, b = fv[s + ((k + 1) % n)]! * 3;
      nx += (rest[a + 1]! - rest[b + 1]!) * (rest[a + 2]! + rest[b + 2]!);
      ny += (rest[a + 2]! - rest[b + 2]!) * (rest[a]! + rest[b]!);
      nz += (rest[a]! - rest[b]!) * (rest[a + 1]! + rest[b + 1]!);
    }
    const l = Math.hypot(nx, ny, nz) || 1;
    normals[f * 3] = nx / l;
    normals[f * 3 + 1] = ny / l;
    normals[f * 3 + 2] = nz / l;
  }
  // First face and corner inputs of each edge, then compare with the second face.
  const first = new Map<number, { face: number; a: number; ia: number; ib: number }>();
  const uv = input.uvs;
  const sameUv = (x: number, y: number): boolean => !uv || (Math.abs(uv[x * 2]! - uv[y * 2]!) < 1e-5 && Math.abs(uv[x * 2 + 1]! - uv[y * 2 + 1]!) < 1e-5);
  const cosLimit = Math.cos((angle * Math.PI) / 180);
  for (let f = 0; f < faceCount; f++) {
    const s = fs[f]!, n = fs[f + 1]! - s;
    for (let k = 0; k < n; k++) {
      const a = fv[s + k]!, b = fv[s + ((k + 1) % n)]!;
      const key = edgeKey(a, b);
      const ia = ci[s + k]!, ib = ci[s + ((k + 1) % n)]!;
      const other = first.get(key);
      if (!other) {
        first.set(key, { face: f, a, ia, ib });
        continue;
      }
      let s0 = 0;
      // Usually the other face walks the edge the opposite way (its b-corner is our a-corner).
      const same = other.a === a ? sameUv(other.ia, ia) && sameUv(other.ib, ib) : sameUv(other.ib, ia) && sameUv(other.ia, ib);
      if (seam > 0 && uv && !same) s0 = seam;
      if (angle > 0) {
        const d = normals[f * 3]! * normals[other.face * 3]! + normals[f * 3 + 1]! * normals[other.face * 3 + 1]! + normals[f * 3 + 2]! * normals[other.face * 3 + 2]!;
        if (d < cosLimit) {
          const deg = (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI;
          s0 = Math.max(s0, Math.min(1, (deg - angle) / 30) * (input.featureSharpness ?? 1));
        }
      }
      // CLOTH2: rims and relief details tag their crisp edges per vertex.
      if (tags) s0 = Math.max(s0, Math.min(tags[ia] ?? 0, tags[ib] ?? 0));
      if (s0 > 0) sharp.set(key, s0);
    }
  }
  return sharp;
}
