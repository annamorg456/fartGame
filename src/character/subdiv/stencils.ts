// Catmull-Clark stencil tables (SMOOTH1, SPEC §5.9), OpenSubdiv-style: every vertex of level k+1 is a fixed weighted
// sum of level-k vertices, so the GPU rebuilds the smooth surface from the deformed cage each frame (subdivide after
// deforming). Rules: face points average their face; edge points average the edge ends and the two face points
// (sharp edges: the midpoint); vertex points use (Q + 2R + (n−3)S)/n, the crease rule (6v + a + b)/8 on two sharp
// edges and stay put on corners. Semi-sharp creases blend the smooth and sharp rules and lose one unit of sharpness
// per level. Each new vertex also lists its linear parents (geomorphing blends from the coarser level).
// Pure: no three.js.
import { edgeKey, type PolyLevel } from './topology.ts';

export interface StencilTable {
  /** New vertex count: previous vertices, then one per edge, then one per face. */
  count: number;
  /** Stencil of new vertex i: entries offsets[i] .. offsets[i + 1] − 1. */
  offsets: Int32Array;
  indices: Int32Array;
  weights: Float32Array;
  /** Linear parents (4 previous-level ids per new vertex, −1 = unused): vertex 1, edge 2, face 3–4. */
  parents: Int32Array;
}

/** Vertex rule of a previous-level vertex (the cage fitting uses the same classification). */
export const VertexRule = { Smooth: 0, Crease: 1, Corner: 2 } as const;

export interface Adjacency {
  edgeCount: number;
  /** Edge ends (2 per edge). */
  edgeVerts: Int32Array;
  /** Edge sharpness (Infinity on boundaries and non-manifold edges). */
  edgeSharp: Float32Array;
  /** Vertex → incident edges (CSR). */
  vertEdgeStart: Int32Array;
  vertEdges: Int32Array;
  /** Vertex → incident faces (CSR). */
  vertFaceStart: Int32Array;
  vertFaces: Int32Array;
  rule: Uint8Array;
  /** Blend of the vertex rule with the smooth rule (1 = the rule alone). */
  ruleSharpness: Float32Array;
  /** The two sharp edges of crease vertices (−1 otherwise). */
  creaseEdges: Int32Array;
}

export interface Refinement {
  table: StencilTable;
  next: PolyLevel;
  adjacency: Adjacency;
}

/** Small accumulator for one stencil (merges repeated ids). */
class Acc {
  ids: number[] = [];
  ws: number[] = [];
  add(id: number, w: number): void {
    const i = this.ids.indexOf(id);
    if (i >= 0) this.ws[i]! += w;
    else {
      this.ids.push(id);
      this.ws.push(w);
    }
  }
  clear(): void {
    this.ids.length = 0;
    this.ws.length = 0;
  }
}

export function adjacencyOf(level: PolyLevel): { adjacency: Adjacency; faceEdge: Int32Array } {
  const { faceStart, faceVerts, vertexCount: V } = level;
  const F = faceStart.length - 1;
  const edgeOf = new Map<number, number>();
  const ev: number[] = [];
  const efCount: number[] = [];
  const faceEdge = new Int32Array(faceVerts.length);
  for (let f = 0; f < F; f++) {
    const s = faceStart[f]!, n = faceStart[f + 1]! - s;
    for (let k = 0; k < n; k++) {
      const a = faceVerts[s + k]!, b = faceVerts[s + ((k + 1) % n)]!;
      const key = edgeKey(a, b);
      let e = edgeOf.get(key);
      if (e === undefined) {
        e = efCount.length;
        edgeOf.set(key, e);
        ev.push(a, b);
        efCount.push(0);
      }
      efCount[e]!++;
      faceEdge[s + k] = e;
    }
  }
  const E = efCount.length;
  const edgeVerts = Int32Array.from(ev);
  const edgeSharp = new Float32Array(E);
  for (const [key, e] of edgeOf) edgeSharp[e] = efCount[e] !== 2 ? Infinity : level.sharp.get(key) ?? 0;

  const vertEdgeStart = new Int32Array(V + 1);
  for (let e = 0; e < E; e++) {
    vertEdgeStart[edgeVerts[e * 2]! + 1]!++;
    vertEdgeStart[edgeVerts[e * 2 + 1]! + 1]!++;
  }
  for (let v = 0; v < V; v++) vertEdgeStart[v + 1]! += vertEdgeStart[v]!;
  const vertEdges = new Int32Array(vertEdgeStart[V]!);
  const fill = vertEdgeStart.slice(0, V);
  for (let e = 0; e < E; e++) {
    vertEdges[fill[edgeVerts[e * 2]!]!++] = e;
    vertEdges[fill[edgeVerts[e * 2 + 1]!]!++] = e;
  }
  const vertFaceStart = new Int32Array(V + 1);
  for (let c = 0; c < faceVerts.length; c++) vertFaceStart[faceVerts[c]! + 1]!++;
  for (let v = 0; v < V; v++) vertFaceStart[v + 1]! += vertFaceStart[v]!;
  const vertFaces = new Int32Array(vertFaceStart[V]!);
  const ffill = vertFaceStart.slice(0, V);
  for (let f = 0; f < F; f++) for (let c = faceStart[f]!; c < faceStart[f + 1]!; c++) vertFaces[ffill[faceVerts[c]!]!++] = f;

  const rule = new Uint8Array(V);
  const ruleSharpness = new Float32Array(V);
  const creaseEdges = new Int32Array(V * 2).fill(-1);
  for (let v = 0; v < V; v++) {
    const n = vertEdgeStart[v + 1]! - vertEdgeStart[v]!;
    const m = vertFaceStart[v + 1]! - vertFaceStart[v]!;
    const sharpEdges: number[] = [];
    let sum = 0;
    for (let i = vertEdgeStart[v]!; i < vertEdgeStart[v + 1]!; i++) {
      const e = vertEdges[i]!;
      if (edgeSharp[e]! > 0) {
        sharpEdges.push(e);
        sum += edgeSharp[e]!;
      }
    }
    const smoothValid = m === n && n >= 3;
    const k = sharpEdges.length;
    const sv = k > 0 ? sum / k : 0;
    if (k < 2 && smoothValid) {
      rule[v] = VertexRule.Smooth;
      ruleSharpness[v] = 0;
    } else if (k === 2 && !(m === 1 && n === 2)) {
      rule[v] = VertexRule.Crease;
      ruleSharpness[v] = smoothValid ? Math.min(1, sv) : 1;
      creaseEdges[v * 2] = sharpEdges[0]!;
      creaseEdges[v * 2 + 1] = sharpEdges[1]!;
    } else {
      rule[v] = VertexRule.Corner;
      ruleSharpness[v] = smoothValid && k > 2 ? Math.min(1, sv) : 1;
    }
  }
  return {
    adjacency: { edgeCount: E, edgeVerts, edgeSharp, vertEdgeStart, vertEdges, vertFaceStart, vertFaces, rule, ruleSharpness, creaseEdges },
    faceEdge,
  };
}

/** One Catmull-Clark step: stencils of the next level over this one, and the next level's faces. */
export function refine(level: PolyLevel): Refinement {
  const { faceStart, faceVerts, vertexCount: V } = level;
  const F = faceStart.length - 1;
  const { adjacency: adj, faceEdge } = adjacencyOf(level);
  const E = adj.edgeCount;
  const count = V + E + F;
  const offsets = new Int32Array(count + 1);
  const indices: number[] = [];
  const weights: number[] = [];
  const parents = new Int32Array(count * 4).fill(-1);
  const acc = new Acc();
  const flush = (id: number): void => {
    for (let i = 0; i < acc.ids.length; i++) {
      if (acc.ws[i] === 0) continue;
      indices.push(acc.ids[i]!);
      weights.push(acc.ws[i]!);
    }
    offsets[id + 1] = indices.length;
    acc.clear();
  };
  const faceAvg = (f: number, w: number, into: Acc): void => {
    if (f < 0) return;
    const s = faceStart[f]!, n = faceStart[f + 1]! - s;
    for (let c = s; c < s + n; c++) into.add(faceVerts[c]!, w / n);
  };

  // Vertex points.
  for (let v = 0; v < V; v++) {
    parents[v * 4] = v;
    const r = adj.rule[v]!;
    const s = r === VertexRule.Smooth ? 0 : adj.ruleSharpness[v]!;
    if (s < 1) smoothVertex(v, 1 - s, acc);
    if (s > 0) {
      if (r === VertexRule.Crease) {
        acc.add(v, 0.75 * s);
        for (let j = 0; j < 2; j++) {
          const e = adj.creaseEdges[v * 2 + j]!;
          const other = adj.edgeVerts[e * 2]! === v ? adj.edgeVerts[e * 2 + 1]! : adj.edgeVerts[e * 2]!;
          acc.add(other, 0.125 * s);
        }
      } else acc.add(v, s);
    }
    flush(v);
  }
  function smoothVertex(v: number, scale: number, into: Acc): void {
    const n = adj.vertEdgeStart[v + 1]! - adj.vertEdgeStart[v]!;
    const m = adj.vertFaceStart[v + 1]! - adj.vertFaceStart[v]!;
    into.add(v, (scale * (n - 3)) / n);
    for (let i = adj.vertEdgeStart[v]!; i < adj.vertEdgeStart[v + 1]!; i++) {
      const e = adj.vertEdges[i]!;
      into.add(adj.edgeVerts[e * 2]!, scale / (n * n));
      into.add(adj.edgeVerts[e * 2 + 1]!, scale / (n * n));
    }
    for (let i = adj.vertFaceStart[v]!; i < adj.vertFaceStart[v + 1]!; i++) faceAvg(adj.vertFaces[i]!, scale / (n * m), into);
  }

  // Edge points.
  const edgeFaces = new Int32Array(E * 2).fill(-1);
  for (let f = 0; f < F; f++) {
    for (let c = faceStart[f]!; c < faceStart[f + 1]!; c++) {
      const e = faceEdge[c]!;
      if (edgeFaces[e * 2] === -1) edgeFaces[e * 2] = f;
      else if (edgeFaces[e * 2 + 1] === -1) edgeFaces[e * 2 + 1] = f;
    }
  }
  for (let e = 0; e < E; e++) {
    const id = V + e;
    const a = adj.edgeVerts[e * 2]!, b = adj.edgeVerts[e * 2 + 1]!;
    parents[id * 4] = a;
    parents[id * 4 + 1] = b;
    const s = Math.min(1, adj.edgeSharp[e]!);
    if (s < 1) {
      acc.add(a, 0.25 * (1 - s));
      acc.add(b, 0.25 * (1 - s));
      faceAvg(edgeFaces[e * 2]!, 0.25 * (1 - s), acc);
      faceAvg(edgeFaces[e * 2 + 1]!, 0.25 * (1 - s), acc);
    }
    if (s > 0) {
      acc.add(a, 0.5 * s);
      acc.add(b, 0.5 * s);
    }
    flush(id);
  }

  // Face points.
  for (let f = 0; f < F; f++) {
    const id = V + E + f;
    const s = faceStart[f]!, n = faceStart[f + 1]! - s;
    for (let k = 0; k < n && k < 4; k++) parents[id * 4 + k] = faceVerts[s + k]!;
    faceAvg(f, 1, acc);
    flush(id);
  }

  // Child faces: one quad per corner [corner, next edge point, face point, previous edge point].
  const childCount = faceVerts.length;
  const nfStart = new Int32Array(childCount + 1);
  const nfVerts = new Int32Array(childCount * 4);
  const nBase = new Int32Array(childCount);
  const nW = new Float32Array(childCount * 16);
  const W = level.cornerW;
  let q = 0;
  for (let f = 0; f < F; f++) {
    const s = faceStart[f]!, n = faceStart[f + 1]! - s;
    const center = [0, 0, 0, 0];
    for (let k = 0; k < n; k++) for (let j = 0; j < 4; j++) center[j]! += W[(s + k) * 4 + j]! / n;
    for (let k = 0; k < n; k++) {
      const c = s + k, next = s + ((k + 1) % n), prev = s + ((k + n - 1) % n);
      nfVerts[q * 4] = faceVerts[c]!;
      nfVerts[q * 4 + 1] = V + faceEdge[c]!;
      nfVerts[q * 4 + 2] = V + E + f;
      nfVerts[q * 4 + 3] = V + faceEdge[prev]!;
      for (let j = 0; j < 4; j++) {
        nW[q * 16 + j] = W[c * 4 + j]!;
        nW[q * 16 + 4 + j] = (W[c * 4 + j]! + W[next * 4 + j]!) / 2;
        nW[q * 16 + 8 + j] = center[j]!;
        nW[q * 16 + 12 + j] = (W[prev * 4 + j]! + W[c * 4 + j]!) / 2;
      }
      nBase[q] = level.baseFace[f]!;
      q++;
      nfStart[q] = q * 4;
    }
  }
  // Creases lose one unit of sharpness per level (boundaries stay boundaries by themselves).
  const sharp = new Map<number, number>();
  for (let e = 0; e < E; e++) {
    const s = adj.edgeSharp[e]!;
    if (!(s > 1) || s === Infinity) continue;
    const mid = V + e;
    sharp.set(edgeKey(adj.edgeVerts[e * 2]!, mid), s - 1);
    sharp.set(edgeKey(mid, adj.edgeVerts[e * 2 + 1]!), s - 1);
  }
  return {
    table: { count, offsets, indices: Int32Array.from(indices), weights: Float32Array.from(weights), parents },
    next: { vertexCount: count, faceStart: nfStart, faceVerts: nfVerts, baseFace: nBase, cornerW: nW, sharp },
    adjacency: adj,
  };
}

/** Applies a stencil table to per-vertex data (itemSize floats per vertex). */
export function applyStencils(table: StencilTable, prev: ArrayLike<number>, itemSize: number): Float32Array {
  const out = new Float32Array(table.count * itemSize);
  for (let i = 0; i < table.count; i++) {
    for (let e = table.offsets[i]!; e < table.offsets[i + 1]!; e++) {
      const src = table.indices[e]! * itemSize, w = table.weights[e]!;
      for (let k = 0; k < itemSize; k++) out[i * itemSize + k]! += w * prev[src + k]!;
    }
  }
  return out;
}

/** Bytes of a table on the GPU (offsets RG32F, entries RG32F, parents RGBA32F). */
export function tableBytes(table: StencilTable): number {
  return table.count * 8 + table.indices.length * 8 + table.count * 16;
}

/** Largest stencil (the pass shader loops up to MAX_STENCIL entries). */
export function maxStencil(table: StencilTable): number {
  let max = 0;
  for (let i = 0; i < table.count; i++) max = Math.max(max, table.offsets[i + 1]! - table.offsets[i]!);
  return max;
}
