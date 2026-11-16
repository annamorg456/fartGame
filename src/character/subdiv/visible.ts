// The drawable vertices of a subdivided level (SMOOTH1): one vertex per (level vertex, face-varying sources), so UVs,
// stubble/scalp weights and mask cells stay put across seams and cell borders while positions come from the shared
// level vertex. Face-varying data is linear in the base face (weights over its corners). Pure: no three.js.
import type { Cage, PolyLevel } from './topology.ts';

export interface VisibleData {
  /** Output vertex → level vertex id (the deformed position/normal texel). */
  ref: Int32Array;
  /** 4 input vertex ids per output vertex (−1 unused) and their weights (face-varying interpolation). */
  srcIds: Int32Array;
  srcW: Float32Array;
  /** Two triangles per level quad, over output vertices. */
  index: Uint32Array;
  /** Quads of the level (triangles = 2 × faces). */
  faces: number;
}

const QUANT = 1e6;

export function visibleData(cage: Cage, level: PolyLevel): VisibleData {
  const corners = level.faceVerts.length;
  const head = new Int32Array(level.vertexCount).fill(-1);
  const next = new Int32Array(corners);
  const sigIds = new Int32Array(corners * 4);
  const sigW = new Int32Array(corners * 4);
  const outW = new Float32Array(corners * 4);
  const ref = new Int32Array(corners);
  const cornerOut = new Uint32Array(corners);
  const ids = new Int32Array(4);
  const ws = new Float64Array(4);
  const wq = new Int32Array(4);
  let out = 0;
  const F = level.faceStart.length - 1;
  const base0 = cage.level0.faceStart;
  for (let f = 0; f < F; f++) {
    const bf = level.baseFace[f]!;
    const bs = base0[bf]!, bn = base0[bf + 1]! - bs;
    for (let c = level.faceStart[f]!; c < level.faceStart[f + 1]!; c++) {
      // Canonical sources: (input id, quantized weight) sorted by id, zero weights dropped.
      let k = 0;
      for (let j = 0; j < bn && j < 4; j++) {
        const w = level.cornerW[c * 4 + j]!;
        if (w < 1e-7) continue;
        ids[k] = cage.cornerInput[bs + j]!;
        ws[k] = w;
        k++;
      }
      for (let j = k; j < 4; j++) {
        ids[j] = -1;
        ws[j] = 0;
      }
      // Insertion sort by id (unused slots last), then quantize.
      for (let i = 1; i < k; i++) {
        const id = ids[i]!, w = ws[i]!;
        let j = i - 1;
        for (; j >= 0 && ids[j]! > id; j--) {
          ids[j + 1] = ids[j]!;
          ws[j + 1] = ws[j]!;
        }
        ids[j + 1] = id;
        ws[j + 1] = w;
      }
      for (let j = 0; j < 4; j++) wq[j] = Math.round(ws[j]! * QUANT);
      const lv = level.faceVerts[c]!;
      let found = -1;
      for (let o = head[lv]!; o !== -1; o = next[o]!) {
        let same = true;
        for (let j = 0; j < 4 && same; j++) same = sigIds[o * 4 + j] === ids[j] && sigW[o * 4 + j] === wq[j];
        if (same) {
          found = o;
          break;
        }
      }
      if (found === -1) {
        found = out++;
        for (let j = 0; j < 4; j++) {
          sigIds[found * 4 + j] = ids[j]!;
          sigW[found * 4 + j] = wq[j]!;
          outW[found * 4 + j] = ws[j]!;
        }
        ref[found] = lv;
        next[found] = head[lv]!;
        head[lv] = found;
      }
      cornerOut[c] = found;
    }
  }
  const index = new Uint32Array(F * 6);
  for (let f = 0; f < F; f++) {
    const s = level.faceStart[f]!;
    const o = f * 6;
    index[o] = cornerOut[s]!;
    index[o + 1] = cornerOut[s + 1]!;
    index[o + 2] = cornerOut[s + 2]!;
    index[o + 3] = cornerOut[s]!;
    index[o + 4] = cornerOut[s + 2]!;
    index[o + 5] = cornerOut[s + 3]!;
  }
  return { ref: ref.slice(0, out), srcIds: sigIds.slice(0, out * 4), srcW: outW.slice(0, out * 4), index, faces: F };
}

/** Interpolates a per-input-vertex attribute (itemSize floats) to the output vertices. */
export function interpolate(data: VisibleData, values: ArrayLike<number>, itemSize: number, categorical = false): Float32Array {
  const n = data.ref.length;
  const out = new Float32Array(n * itemSize);
  for (let v = 0; v < n; v++) {
    if (categorical) {
      const id = data.srcIds[v * 4]!;
      for (let k = 0; k < itemSize; k++) out[v * itemSize + k] = values[id * itemSize + k]!;
      continue;
    }
    for (let j = 0; j < 4; j++) {
      const id = data.srcIds[v * 4 + j]!;
      if (id < 0) break;
      const w = data.srcW[v * 4 + j]!;
      for (let k = 0; k < itemSize; k++) out[v * itemSize + k]! += w * values[id * itemSize + k]!;
    }
  }
  return out;
}
