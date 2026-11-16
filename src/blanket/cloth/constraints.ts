// Distance constraints of the cloth grid (SPEC §44.1, BLQ1): stretch (grid edges), shear (both diagonals of every
// cell) and bending (skip-one springs along and across, which also keep a thick duvet from folding to a crease),
// solved with XPBD: one Gauss-Seidel pass per substep, λ restarting at 0 (small-step XPBD), compliance per kind. Pure.
//
// Grid: `na` segments along the cloth (rows i = 0 head hem … na foot hem) and `nw` across (columns j = 0 the right
// (−X) hem … nw the left (+X) hem); particle index = i·(nw + 1) + j.

export const STRETCH = 0;
export const SHEAR = 1;
export const BEND = 2;

export interface DistanceSet {
  count: number;
  a: Int32Array;
  b: Int32Array;
  rest: Float64Array;
  kind: Uint8Array;
}

export const gridIndex = (nw: number, i: number, j: number): number => i * (nw + 1) + j;

/** Every distance constraint of an (na × nw)-segment grid with rest spacings `da` (along) and `dw` (across). */
export function buildDistances(na: number, nw: number, da: number, dw: number): DistanceSet {
  const pairs: Array<[number, number, number, number]> = [];
  const diag = Math.hypot(da, dw);
  // Stretch: rows first, then columns.
  for (let i = 0; i <= na; i++) for (let j = 0; j < nw; j++) pairs.push([gridIndex(nw, i, j), gridIndex(nw, i, j + 1), dw, STRETCH]);
  for (let i = 0; i < na; i++) for (let j = 0; j <= nw; j++) pairs.push([gridIndex(nw, i, j), gridIndex(nw, i + 1, j), da, STRETCH]);
  // Shear: both diagonals.
  for (let i = 0; i < na; i++) {
    for (let j = 0; j < nw; j++) {
      pairs.push([gridIndex(nw, i, j), gridIndex(nw, i + 1, j + 1), diag, SHEAR]);
      pairs.push([gridIndex(nw, i, j + 1), gridIndex(nw, i + 1, j), diag, SHEAR]);
    }
  }
  // Bending: skip-one along rows and columns.
  for (let i = 0; i <= na; i++) for (let j = 0; j + 2 <= nw; j++) pairs.push([gridIndex(nw, i, j), gridIndex(nw, i, j + 2), 2 * dw, BEND]);
  for (let i = 0; i + 2 <= na; i++) for (let j = 0; j <= nw; j++) pairs.push([gridIndex(nw, i, j), gridIndex(nw, i + 2, j), 2 * da, BEND]);
  const count = pairs.length;
  const out: DistanceSet = { count, a: new Int32Array(count), b: new Int32Array(count), rest: new Float64Array(count), kind: new Uint8Array(count) };
  pairs.forEach(([a, b, rest, kind], k) => {
    out.a[k] = a;
    out.b[k] = b;
    out.rest[k] = rest;
    out.kind[k] = kind;
  });
  return out;
}

/**
 * One XPBD pass over the constraints. `x` = positions (3 per particle), `w` = inverse masses, `alphaTilde` =
 * compliance / h² per kind [stretch, shear, bend]. Constraints of a kind can be skipped (`kinds` bit mask).
 */
export function solveDistances(x: Float64Array, w: Float64Array, set: DistanceSet, alphaTilde: readonly [number, number, number], kinds = 0b111): void {
  const { a, b, rest, kind, count } = set;
  for (let k = 0; k < count; k++) {
    const kd = kind[k]!;
    if (!((kinds >> kd) & 1)) continue;
    const ia = a[k]!;
    const ib = b[k]!;
    const wa = w[ia]!;
    const wb = w[ib]!;
    const ws = wa + wb;
    if (ws <= 0) continue;
    const pa = ia * 3;
    const pb = ib * 3;
    const dx = x[pa]! - x[pb]!;
    const dy = x[pa + 1]! - x[pb + 1]!;
    const dz = x[pa + 2]! - x[pb + 2]!;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 1e-9) continue;
    const c = len - rest[k]!;
    const s = -c / (ws + alphaTilde[kd]!) / len;
    x[pa] = x[pa]! + dx * s * wa;
    x[pa + 1] = x[pa + 1]! + dy * s * wa;
    x[pa + 2] = x[pa + 2]! + dz * s * wa;
    x[pb] = x[pb]! - dx * s * wb;
    x[pb + 1] = x[pb + 1]! - dy * s * wb;
    x[pb + 2] = x[pb + 2]! - dz * s * wb;
  }
}

/** Largest relative length error (|len − rest| / rest) of the constraints of one kind. */
export function maxError(x: Float64Array, set: DistanceSet, which: number): number {
  let worst = 0;
  for (let k = 0; k < set.count; k++) {
    if (set.kind[k] !== which) continue;
    const pa = set.a[k]! * 3;
    const pb = set.b[k]! * 3;
    const len = Math.hypot(x[pa]! - x[pb]!, x[pa + 1]! - x[pb + 1]!, x[pa + 2]! - x[pb + 2]!);
    const rest = set.rest[k]!;
    worst = Math.max(worst, Math.abs(len - rest) / rest);
  }
  return worst;
}
