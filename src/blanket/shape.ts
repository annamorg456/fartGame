// Blanket shape function (SPEC §28.1, BL1): maps a cloth point to bed space, a pure function of the params, the bed
// support and the capsule heightfield. Pure (no three.js); blanketMesh.ts evaluates it on a grid every frame something
// changes, and the grips, the picking and the tests use the same function.
//
// Cloth coordinates: `a` = distance along the cloth from the head hem (0) to the foot hem (clothLength); u = 1 − a / L
// (u = 0 foot … 1 head, §28.1); `w` = across, +w = +X = the lying person's left.
// 1. Fold (cover): the head part of the cloth (a < F) is folded back toward the foot around a rounded fold of radius R
//    and rests one thickness on top; F shrinks to 0 at cover 1 (flat up to the pillows) and the fold vanishes with it.
// 2. Drape: the flat frame (p along the bed, w across, layer height h) wraps over the rounded foot and side edges
//    (outer layers on a larger radius) and hangs down, never below the floor.
// 3. Side lift: one side's edge turns up from a hinge near the middle instead of hanging down.
// 4. Wrinkles: small seeded vertex noise (stronger near the fold); the normal map does the fine weave.
// 5. Conformity: the cloth rests on the heightfield (smooth max), so it drapes over bodies from above only.
import type { Heightfield } from './heightfield.ts';
import { type BedSupport, type BlanketParams, clamp01, clampCover, clothSize, COVER_MAX } from './model.ts';

/** Fold radius range (m) for fold 0 … 1. */
const FOLD_RADIUS: [number, number] = [0.02, 0.08];
/** How far (m) the fold's puff settles along the flap, fold 0 … 1. */
const FOLD_DECAY: [number, number] = [0.03, 0.18];
/** At cover 0 the fold line sits this far (m) from the foot edge (the support's `footFoldGap` overrides it). */
const FOOT_FOLD_GAP = 0.45;
/** Side lift at 1: hinge (m from the center line), bend radius (m) and the hem's angle (up). */
const LIFT_HINGE = 0.12;
const LIFT_RADIUS = 0.3;
const LIFT_ANGLE = (45 * Math.PI) / 180;
/** Wrinkle vertex noise amplitude (m) at wrinkle 1. */
const WRINKLE_AMP = 0.007;
/** BL3: field heights past the foot edge between these (m) blend the foot hang from hanging to draped over a body. */
const DRAPE_FROM = 0.03;
const DRAPE_FULL = 0.1;
/** Smooth-max blend width (m) of the body conformity. */
export const CONFORM_K = 0.04;

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const smooth01 = (t: number): number => t * t * (3 - 2 * t);

/** Polynomial smooth max (≥ max(a, b); adds up to k/4 where a ≈ b). */
export function smax(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
}

interface SideTurn {
  /** Cloth distance from the center line where the turn starts. */
  t0: number;
  /** Bend radius of the base layer. */
  rho: number;
  /** Signed turn angle: −π/2 hangs straight down, > 0 lifts. */
  alpha: number;
}

/** Everything the per-point evaluation needs, derived once per (params, support). */
export interface ShapeConsts {
  support: BedSupport;
  clothWidth: number;
  clothLength: number;
  footZ: number;
  /** Fold length along the cloth (0 = no fold), effective fold radius and puff decay. */
  F: number;
  R: number;
  decay: number;
  /** BL3: cloth slide toward the head past cover 1 (m). */
  S: number;
  /** [left (+X), right (−X)]. */
  sides: [SideTurn, SideTurn];
  wrinkle: number;
  waves: Float64Array;
}

/**
 * BL3 (§38.1): cover past 1 (up to COVER_MAX) slides the whole cloth toward the head so its hem passes over the
 * pillows (heads under it show as bumps); 0 for supports without pillows (couch throws). Meters.
 */
export function coverSlide(s: BedSupport, cover: number): number {
  if (!(cover > 1)) return 0;
  const p = s.pillowArea;
  if (p.minZ > p.maxZ) return 0;
  const reach = Math.max(0, s.coverHeadZ - (p.minZ + 0.03));
  return reach * Math.min(1, (cover - 1) / (COVER_MAX - 1));
}

/** Fold length at a cover value: 0 at cover 1, up to the foot gap at cover 0. */
export function foldLength(s: BedSupport, cover: number): number {
  const footZ = s.centerZ + s.length / 2;
  const max = Math.max(0, footZ - (s.footFoldGap ?? FOOT_FOLD_GAP) - s.coverHeadZ);
  return (1 - clamp01(cover)) * max;
}

/** Inverse of the cover grip: the cover value whose fold line (or, past 1, head hem) sits at bed-space z. */
export function coverFromZ(s: BedSupport, z: number): number {
  const footZ = s.centerZ + s.length / 2;
  const max = Math.max(1e-6, footZ - (s.footFoldGap ?? FOOT_FOLD_GAP) - s.coverHeadZ);
  if (z < s.coverHeadZ) {
    const reach = coverSlide(s, COVER_MAX);
    if (reach > 1e-6) return clampCover(1 + ((s.coverHeadZ - z) / reach) * (COVER_MAX - 1));
  }
  return clamp01(1 - (z - s.coverHeadZ) / max);
}

function sideTurn(s: BedSupport, lift: number): SideTurn {
  const l = smooth01(clamp01(lift));
  return {
    t0: lerp(s.width / 2 - s.edgeRadius, LIFT_HINGE, l),
    rho: lerp(s.edgeRadius, LIFT_RADIUS, l),
    alpha: lerp(-Math.PI / 2, LIFT_ANGLE, l),
  };
}

/** Seeded wave table for the wrinkle noise: [frequency, dirX, dirZ, phase] × 4. */
function waveTable(seed: number): Float64Array {
  let h = (Math.floor(seed) * 2654435761) >>> 0 || 1;
  const rand = (): number => {
    h = (h + 0x6d2b79f5) >>> 0;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const freqs = [7, 12, 19, 31];
  const out = new Float64Array(freqs.length * 4);
  freqs.forEach((f, i) => {
    const angle = rand() * Math.PI * 2;
    out[i * 4] = f * (0.85 + rand() * 0.3);
    out[i * 4 + 1] = Math.cos(angle);
    out[i * 4 + 2] = Math.sin(angle);
    out[i * 4 + 3] = rand() * Math.PI * 2;
  });
  return out;
}

export type ShapeInput = Pick<BlanketParams, 'cover' | 'fold' | 'sideLiftL' | 'sideLiftR' | 'wrinkle' | 'seed'>;

export function prepareShape(params: ShapeInput, support: BedSupport): ShapeConsts {
  const { width, length } = clothSize(support);
  const fold = clamp01(params.fold);
  const F = foldLength(support, params.cover);
  return {
    support, clothWidth: width, clothLength: length, footZ: support.centerZ + support.length / 2,
    F, R: Math.min(lerp(FOLD_RADIUS[0], FOLD_RADIUS[1], fold), F / Math.PI), decay: lerp(FOLD_DECAY[0], FOLD_DECAY[1], fold),
    S: coverSlide(support, params.cover),
    sides: [sideTurn(support, params.sideLiftL), sideTurn(support, params.sideLiftR)],
    wrinkle: clamp01(params.wrinkle), waves: waveTable(params.seed),
  };
}

// Scratch outputs (allocation-free evaluation).
let TX = 0;
let TY = 0;
let FP = 0;
let FH = 0;
let FD = 0;

/** A turn of a cloth layer `h` above the base, s ≥ 0 past the turn start: sets TX (outward) and TY (up). */
function turn(s: number, rho: number, alpha: number, h: number): void {
  const sg = alpha < 0 ? -1 : 1;
  const rk = Math.max(0.004, rho - sg * h);
  const abs = Math.abs(alpha);
  const arc = rk * abs;
  if (s <= arc) {
    const th = s / rk;
    TX = rk * Math.sin(th);
    TY = sg * rk * (1 - Math.cos(th));
    return;
  }
  const rest = s - arc;
  TX = rk * Math.sin(abs) + rest * Math.cos(alpha);
  TY = sg * rk * (1 - Math.cos(abs)) + rest * Math.sin(alpha);
}

/** Fold: cloth `a` → flat-frame position along the bed (FP), layer height (FH) and distance from the fold line (FD). */
function foldAlong(c: ShapeConsts, a: number): void {
  const { F, R } = c;
  const zf = c.support.coverHeadZ + F;
  if (a >= F) {
    FP = c.support.coverHeadZ - c.S + a;
    FH = 0;
    FD = a - F;
    return;
  }
  const arcLen = Math.PI * R;
  if (a >= F - arcLen) {
    const th = (F - a) / R;
    FP = zf - R * Math.sin(th);
    FH = R * (1 - Math.cos(th));
    FD = 0;
    return;
  }
  const d = F - arcLen - a;
  const thick = Math.min(c.support.thickness, 2 * R);
  FP = zf + d;
  FH = thick + (2 * R - thick) * Math.exp(-d / c.decay);
  FD = d;
}

function wrinkleNoise(c: ShapeConsts, a: number, w: number): number {
  const v = c.waves;
  let n = 0;
  for (let i = 0; i < v.length; i += 4) n += Math.sin(v[i]! * (a * v[i + 1]! + w * v[i + 2]!) + v[i + 3]!) / (1 + i * 0.25);
  return n * 0.45;
}

// Per-row state (everything that depends on `a` only): layer height, wrap offset, z, foot drop, wrinkle gain.
let RH = 0;
let RLH = 0;
let RZ = 0;
let RREL = 0;
let RGAIN = 0;
/** BL3: the flat-frame position along the bed (continues straight past the foot edge) and whether it is past it. */
let RFLAT = 0;
let RPAST = false;

function rowState(c: ShapeConsts, a: number): void {
  const s = c.support;
  foldAlong(c, a);
  RH = FH;
  // The base layer's mid-surface is half a thickness above the mattress: edges wrap at that offset too.
  RLH = FH + s.thickness * 0.5;
  // Foot edge.
  const t0a = c.footZ - s.edgeRadius;
  RZ = FP;
  RREL = 0;
  RFLAT = FP;
  RPAST = FP > t0a;
  if (FP > t0a) {
    turn(FP - t0a, s.edgeRadius, -Math.PI / 2, RLH);
    RZ = t0a + TX;
    RREL = TY;
  }
  const nearFold = c.F > 0 && FD < 0.9 ? 1 + 1.5 * Math.exp(-FD / 0.15) : 1;
  RGAIN = c.wrinkle * WRINKLE_AMP * nearFold;
}

/** Finishes a point of the current row at across `w` with wrinkle noise `noise` (−1…1). */
function finishPoint(c: ShapeConsts, w: number, noise: number, field: Heightfield | null, out: Float32Array | number[], o: number,
  cells: Int32Array | null = null): void {
  const s = c.support;
  const h = RH;
  let rel = RREL;
  // Side edges (or the lifted side).
  const side = w >= 0 ? c.sides[0] : c.sides[1];
  const aw = w >= 0 ? w : -w;
  let x = w;
  if (aw > side.t0) {
    turn(aw - side.t0, side.rho, side.alpha, RLH);
    x = (w >= 0 ? 1 : -1) * (side.t0 + TX);
    rel += TY;
  }
  if (cells && field) {
    // PERF6: the field cells this point reads (the incremental refill only redoes points whose cells changed).
    const k = (o / 3) * 2;
    cells[k] = field.cellOf(x, RZ);
    cells[k + 1] = RPAST && s.kind !== 'couch' ? field.cellOf(x, RFLAT) : -1;
  }
  // Rest on the bodies: flat and lifted parts take the smooth max with the field; hanging parts shift with it.
  let lift = rel;
  let z = RZ;
  if (field?.any) {
    const L = field.sample(x, RZ);
    lift = rel >= 0
      ? smax(rel, L, CONFORM_K) - CONFORM_K * 0.25 * Math.max(0, 1 - rel / CONFORM_K)
      : rel + smax(0, L, CONFORM_K) - CONFORM_K * 0.25;
    // BL3 (§38.3): past the foot edge, a body under the cloth there (kneeling at the foot, feet sticking out) carries
    // the foot hang on top of it instead of letting it hang through the body.
    if (RPAST && s.kind !== 'couch') {
      const Lf = field.sample(x, RFLAT);
      const w = Lf <= DRAPE_FROM ? 0 : Lf >= DRAPE_FULL ? 1 : smooth01((Lf - DRAPE_FROM) / (DRAPE_FULL - DRAPE_FROM));
      if (w > 0) {
        z = lerp(RZ, RFLAT, w);
        lift = lerp(lift, smax(0, Lf, CONFORM_K) - CONFORM_K * 0.25 + (rel < 0 ? 0 : rel), w);
      }
    }
  }
  let y = s.top + s.thickness * 0.5 + h + lift + RGAIN * noise;
  const floor = 0.01 + h * 0.5;
  if (y < floor) y = floor;
  out[o] = x;
  out[o + 1] = y;
  out[o + 2] = z;
}

/**
 * Bed-space position of cloth point (a, w), written to out[o..o+2]. `field` adds the body conformity (null = bare
 * mattress).
 */
export function evalPoint(c: ShapeConsts, a: number, w: number, field: Heightfield | null, out: Float32Array | number[], o = 0): void {
  rowState(c, a);
  finishPoint(c, w, c.wrinkle > 0 ? wrinkleNoise(c, a, w) : 0, field, out, o);
}

/** Grid size: along (a) and across (w) segment counts. */
export const GRID_ALONG = 96;
export const GRID_ACROSS = 64;

/** Cloth coordinates of grid vertex (i along, j across). */
export function gridCoords(c: ShapeConsts, i: number, j: number, na = GRID_ALONG, nw = GRID_ACROSS): [number, number] {
  return [(i / na) * c.clothLength, (j / nw - 0.5) * c.clothWidth];
}

/** The wrinkle noise of every grid vertex (depends on the seed and the cloth size only; cache it per seed). */
export function gridNoise(c: ShapeConsts, na = GRID_ALONG, nw = GRID_ACROSS): Float32Array {
  const out = new Float32Array((na + 1) * (nw + 1));
  let k = 0;
  for (let i = 0; i <= na; i++) {
    const a = (i / na) * c.clothLength;
    for (let j = 0; j <= nw; j++) out[k++] = wrinkleNoise(c, a, (j / nw - 0.5) * c.clothWidth);
  }
  return out;
}

/**
 * Evaluates every grid vertex into `positions` ((na+1)·(nw+1)·3 floats, row = one `a`). Row terms (fold, foot drape)
 * are computed once per row; `noise` is gridNoise() of the same seed (computed here when absent).
 */
export function fillGrid(c: ShapeConsts, field: Heightfield | null, positions: Float32Array, na = GRID_ALONG, nw = GRID_ACROSS,
  noise?: Float32Array, cells: Int32Array | null = null, mask: Uint8Array | null = null): void {
  const table = c.wrinkle > 0 ? noise ?? gridNoise(c, na, nw) : null;
  const row = nw + 1;
  for (let i = 0; i <= na; i++) {
    // PERF6: `mask` (one byte per vertex) refills only the marked points, the same math as a full fill.
    if (mask && rowClean(mask, i * row, row)) continue;
    rowState(c, (i / na) * c.clothLength);
    for (let j = 0; j <= nw; j++) {
      const k = i * row + j;
      if (mask && mask[k] === 0) continue;
      finishPoint(c, (j / nw - 0.5) * c.clothWidth, table ? table[k]! : 0, field, positions, k * 3, cells);
    }
  }
}

function rowClean(mask: Uint8Array, from: number, count: number): boolean {
  for (let k = from; k < from + count; k++) if (mask[k] !== 0) return false;
  return true;
}

/**
 * Normals from finite differences of the evaluated function (central differences on the grid, one-sided at the
 * hems), oriented so the base layer faces up: n = (∂P/∂a) × (∂P/∂w).
 */
export function gridNormals(positions: Float32Array, normals: Float32Array, na = GRID_ALONG, nw = GRID_ACROSS,
  mask: Uint8Array | null = null): void {
  const row = nw + 1;
  for (let i = 0; i <= na; i++) {
    const i0 = i > 0 ? i - 1 : i;
    const i1 = i < na ? i + 1 : i;
    for (let j = 0; j <= nw; j++) {
      if (mask && mask[i * row + j] === 0) continue;
      const j0 = j > 0 ? j - 1 : j;
      const j1 = j < nw ? j + 1 : j;
      const pa1 = (i1 * row + j) * 3;
      const pa0 = (i0 * row + j) * 3;
      const pw1 = (i * row + j1) * 3;
      const pw0 = (i * row + j0) * 3;
      const ax = positions[pa1]! - positions[pa0]!;
      const ay = positions[pa1 + 1]! - positions[pa0 + 1]!;
      const az = positions[pa1 + 2]! - positions[pa0 + 2]!;
      const wx = positions[pw1]! - positions[pw0]!;
      const wy = positions[pw1 + 1]! - positions[pw0 + 1]!;
      const wz = positions[pw1 + 2]! - positions[pw0 + 2]!;
      let nx = ay * wz - az * wy;
      let ny = az * wx - ax * wz;
      let nz = ax * wy - ay * wx;
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;
      const o = (i * row + j) * 3;
      normals[o] = nx;
      normals[o + 1] = ny;
      normals[o + 2] = nz;
    }
  }
}

/** Bed-space points for the viewport grips (§28.2): the cover line, the fold band and both side hems. */
export function gripPoints(c: ShapeConsts, field: Heightfield | null): { cover: number[]; fold: number[]; left: number[]; right: number[] } {
  const cover = [0, 0, 0];
  const fold = [0, 0, 0];
  const left = [0, 0, 0];
  const right = [0, 0, 0];
  const front = Math.max(0, c.F - (Math.PI * c.R) / 2);
  evalPoint(c, front, 0, field, cover);
  evalPoint(c, Math.max(0, c.F - Math.PI * c.R), c.clothWidth * 0.22, field, fold);
  const mid = Math.min(c.clothLength, Math.max(c.F, 0) + 0.25 * (c.clothLength - c.F));
  evalPoint(c, mid, c.clothWidth / 2, field, left);
  evalPoint(c, mid, -c.clothWidth / 2, field, right);
  return { cover, fold, left, right };
}
