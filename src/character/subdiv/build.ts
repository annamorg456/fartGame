// Builds everything a subdivided mesh needs from its rest cage (SMOOTH1): the welded cage, the fitted rest positions
// (shape kept), level-1 tables right away and level-2 tables in a second step (they take most of the time, so the
// worker posts level 1 first). Stencil and parent ids of level 1 are remapped to input vertex ids, because the deform
// pass writes one texel per input vertex. Pure: no three.js (runs in the worker and in tests).
import { fitRest, limitError, limitMasks } from './fit.ts';
import { applyStencils, maxStencil, type Refinement, refine, type StencilTable, tableBytes } from './stencils.ts';
import { buildCage, type Cage, type CageInput } from './topology.ts';
import { type VisibleData, visibleData } from './visible.ts';

export interface SubdivOptions {
  /** Jacobi steps of the cage fitting (0 = no fitting). */
  fitIterations: number;
  /** Largest cage move of the fitting (m). */
  fitMaxOffset: number;
  seamSharpness: number;
  featureAngle: number;
  featureSharpness: number;
}

/** Bodies: creases only on strong features (lip line, nails, fingertips; eyelids are boundaries). */
export const BODY_OPTIONS: SubdivOptions = { fitIterations: 3, fitMaxOffset: 0.002, seamSharpness: 0, featureAngle: 70, featureSharpness: 1 };
/**
 * Garments: hems are boundaries, seams get a soft crease. No dihedral creases and a capped fitting, so small points
 * of the low-poly source (e.g. the bust under the underlayer) round off instead of being reproduced (§6.6).
 */
export const GARMENT_OPTIONS: SubdivOptions = { fitIterations: 2, fitMaxOffset: 0.005, seamSharpness: 0.5, featureAngle: 0, featureSharpness: 0 };

export interface LevelData {
  table: StencilTable;
  vis: VisibleData;
  /** Rest positions of the level vertices (xyz), from the fitted cage. */
  rest: Float32Array;
}

export interface BaseResult {
  /** Input vertex → cage vertex, and one input vertex per cage vertex. */
  weld: Int32Array;
  rep: Int32Array;
  /** Fitted rest positions per cage vertex (xyz); write them to every input vertex of the cage vertex. */
  fitted: Float32Array;
  /** Limit-surface error before and after fitting (m, max over the cage vertices). */
  fitError: [number, number];
  level1: LevelData;
  /** Stats for the logs (stencil memory, faces). */
  stats: { cageVertices: number; faces: number; triangles: number; maxStencil: number; bytes: number };
}

export interface BuildState {
  cage: Cage;
  r1: Refinement;
  fitted: Float32Array;
  rest1: Float32Array;
}

export function buildBase(input: CageInput, options: SubdivOptions): { base: BaseResult; state: BuildState } {
  const cage = buildCage({ ...input, seamSharpness: options.seamSharpness, featureAngle: options.featureAngle, featureSharpness: options.featureSharpness });
  const r1 = refine(cage.level0);
  let fitted = cage.rest;
  let fitError: [number, number] = [0, 0];
  if (options.fitIterations > 0) {
    const masks = limitMasks(cage, r1);
    fitted = fitRest(cage.rest, masks, options.fitIterations, options.fitMaxOffset);
    fitError = [limitError(cage.rest, cage.rest, masks), limitError(fitted, cage.rest, masks)];
  }
  const rest1 = applyStencils(r1.table, fitted, 3);
  const vis = visibleData(cage, r1.next);
  // The deform pass writes input vertices: level-1 stencils read the cage vertex's representative.
  const table: StencilTable = {
    ...r1.table,
    indices: r1.table.indices.map((c) => cage.rep[c]!),
    parents: r1.table.parents.map((c) => (c < 0 ? -1 : cage.rep[c]!)),
  };
  let triangles = 0;
  for (let f = 0; f + 1 < cage.level0.faceStart.length; f++) if (cage.level0.faceStart[f + 1]! - cage.level0.faceStart[f]! === 3) triangles++;
  return {
    base: {
      weld: cage.weld, rep: cage.rep, fitted, fitError, level1: { table, vis, rest: rest1 },
      stats: { cageVertices: cage.level0.vertexCount, faces: cage.level0.faceStart.length - 1, triangles, maxStencil: maxStencil(table), bytes: tableBytes(table) },
    },
    state: { cage, r1, fitted, rest1 },
  };
}

export function buildLevel2(state: BuildState): LevelData {
  const r2 = refine(state.r1.next);
  return { table: r2.table, vis: visibleData(state.cage, r2.next), rest: applyStencils(r2.table, state.rest1, 3) };
}

/** Typed arrays of a level (for worker transfers). */
export function levelBuffers(level: LevelData): ArrayBuffer[] {
  const { table, vis, rest } = level;
  return [table.offsets, table.indices, table.weights, table.parents, vis.ref, vis.srcIds, vis.srcW, vis.index, rest].map((a) => a.buffer as ArrayBuffer);
}
