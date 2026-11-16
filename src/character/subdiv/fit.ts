// Cage fitting (SMOOTH1, SPEC §5.9 "shape kept"): Catmull-Clark pulls the surface inside the cage on curved areas, so
// the cage is moved until its limit surface passes through the original vertex positions (the BODY1/BODY2 shape and
// the measured heights). A few Jacobi steps C ← C + (P − Lim(C)) on the limit masks; morph deltas are smooth fields
// whose own shrinkage is negligible, so only the rest positions move. Joints and attachments are untouched.
// Pure: no three.js.
import { type Refinement, VertexRule } from './stencils.ts';
import type { Cage } from './topology.ts';

export interface Masks {
  start: Int32Array;
  idx: Int32Array;
  w: Float32Array;
}

/** Limit-position masks of the cage vertices over the cage vertices (the level-1 limit rules expanded through r1). */
export function limitMasks(cage: Cage, r1: Refinement): Masks {
  const V = cage.level0.vertexCount;
  const adj = r1.adjacency;
  const E = adj.edgeCount;
  const ep = (e: number): number => V + e;
  const start = new Int32Array(V + 1);
  const idx: number[] = [];
  const w: number[] = [];
  const level1 = new Map<number, number>();
  const add1 = (id: number, weight: number): void => {
    level1.set(id, (level1.get(id) ?? 0) + weight);
  };
  for (let v = 0; v < V; v++) {
    level1.clear();
    const rule = adj.rule[v]!;
    const s = rule === VertexRule.Smooth ? 0 : adj.ruleSharpness[v]!;
    if (s < 1) {
      const n = adj.vertEdgeStart[v + 1]! - adj.vertEdgeStart[v]!;
      const d = n * (n + 5);
      add1(v, ((1 - s) * n * n) / d);
      for (let i = adj.vertEdgeStart[v]!; i < adj.vertEdgeStart[v + 1]!; i++) add1(ep(adj.vertEdges[i]!), ((1 - s) * 4) / d);
      for (let i = adj.vertFaceStart[v]!; i < adj.vertFaceStart[v + 1]!; i++) add1(V + E + adj.vertFaces[i]!, (1 - s) / d);
    }
    if (s > 0) {
      if (rule === VertexRule.Crease) {
        add1(v, (4 * s) / 6);
        add1(ep(adj.creaseEdges[v * 2]!), s / 6);
        add1(ep(adj.creaseEdges[v * 2 + 1]!), s / 6);
      } else add1(v, s);
    }
    // Expand the level-1 ids through their stencils.
    const merged = new Map<number, number>();
    const t = r1.table;
    for (const [id, weight] of level1) {
      for (let e = t.offsets[id]!; e < t.offsets[id + 1]!; e++) {
        const src = t.indices[e]!;
        merged.set(src, (merged.get(src) ?? 0) + weight * t.weights[e]!);
      }
    }
    for (const [src, weight] of merged) {
      idx.push(src);
      w.push(weight);
    }
    start[v + 1] = idx.length;
  }
  return { start, idx: Int32Array.from(idx), w: Float32Array.from(w) };
}

/**
 * Fitted cage rest positions (xyz per cage vertex). `maxOffset` caps how far a cage vertex may move (m): broad
 * shrinkage is a few millimetres and is undone, while small points and spikes (large corrections) round off.
 */
export function fitRest(rest: Float32Array, masks: Masks, iterations = 3, maxOffset = Infinity): Float32Array {
  const V = rest.length / 3;
  let current = rest.slice();
  for (let it = 0; it < iterations; it++) {
    const next = new Float32Array(rest.length);
    for (let v = 0; v < V; v++) {
      let x = 0, y = 0, z = 0;
      for (let e = masks.start[v]!; e < masks.start[v + 1]!; e++) {
        const u = masks.idx[e]! * 3, k = masks.w[e]!;
        x += k * current[u]!;
        y += k * current[u + 1]!;
        z += k * current[u + 2]!;
      }
      let dx = current[v * 3]! - x, dy = current[v * 3 + 1]! - y, dz = current[v * 3 + 2]! - z;
      const len = Math.hypot(dx, dy, dz);
      if (len > maxOffset) {
        const k = maxOffset / len;
        dx *= k;
        dy *= k;
        dz *= k;
      }
      next[v * 3] = rest[v * 3]! + dx;
      next[v * 3 + 1] = rest[v * 3 + 1]! + dy;
      next[v * 3 + 2] = rest[v * 3 + 2]! + dz;
    }
    current = next;
  }
  return current;
}

/** Largest distance (m) between the limit surface of `cage` and the target positions, at the cage vertices. */
export function limitError(cage: Float32Array, target: Float32Array, masks: Masks): number {
  let max = 0;
  for (let v = 0; v < target.length / 3; v++) {
    let x = 0, y = 0, z = 0;
    for (let e = masks.start[v]!; e < masks.start[v + 1]!; e++) {
      const u = masks.idx[e]! * 3, k = masks.w[e]!;
      x += k * cage[u]!;
      y += k * cage[u + 1]!;
      z += k * cage[u + 2]!;
    }
    max = Math.max(max, Math.hypot(x - target[v * 3]!, y - target[v * 3 + 1]!, z - target[v * 3 + 2]!));
  }
  return max;
}
