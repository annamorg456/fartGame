// Contact distances between a worn outfit's hems and what lies under them (CLOTH3, SPEC §40.6), computed once per
// outfit on the CPU in bind space:
// - hems: the opening edges of a garment as segments. With CLOTH2's `_inner` attribute the edge is the iso-line
//   `_inner` = 0.5 (the rolled apex of fitted garments, the step from fabric to the under-skin rim of generated ones);
//   without it (footwear, accessories) the welded boundary edges;
// - the contact shadow: per point (a body vertex, a garment vertex) the darkening from the nearest hem within its band
//   (0.5–2 cm by the fabric's thickness), (1 − smoothstep(0, band, d))² × strength;
// - overlap selection: garment A shadows garment B along A's hems when A lies over B there (A's hem stands further off
//   the body than B's fabric under it), with the category order as the tie-break.
// Pure: plain arrays in, plain arrays out.

type Vec3 = [number, number, number];

/** Hem segments (6 floats each: a, b) with one band width and strength per segment. */
export interface HemSegments {
  /** Segment end points, 6 floats per segment. */
  ends: Float32Array;
  count: number;
}

const QUANT = 1e4;

/** Hem segments of a garment mesh (positions in bind space, triangle index, optional `_inner`). */
export function hemSegments(positions: ArrayLike<number>, index: ArrayLike<number> | null, inner: ArrayLike<number> | null): HemSegments {
  const n = Math.floor(positions.length / 3);
  const tris = index ? index.length : n;
  const at = (k: number): number => (index ? index[k]! : k);
  const out: number[] = [];
  const pos = (i: number): Vec3 => [positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!];
  if (inner && hasCrossing(inner)) {
    // Marching triangles on f = inner − 0.5 (+ε, so an apex at exactly 0.5 counts as the inside).
    const f = (i: number): number => inner[i]! - 0.5 + 1e-4;
    for (let t = 0; t + 2 < tris; t += 3) {
      const ids = [at(t), at(t + 1), at(t + 2)] as const;
      const pts: Vec3[] = [];
      for (let e = 0; e < 3; e++) {
        const i = ids[e]!, j = ids[(e + 1) % 3]!;
        const fi = f(i), fj = f(j);
        if (inner[i]! < -0.5 || inner[j]! < -0.5) continue;
        if ((fi < 0) === (fj < 0)) continue;
        const s = fi / (fi - fj);
        const a = pos(i), b = pos(j);
        pts.push([a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s]);
      }
      if (pts.length === 2) out.push(...pts[0]!, ...pts[1]!);
    }
    return { ends: Float32Array.from(out), count: out.length / 6 };
  }
  // Welded boundary edges: an edge used by one triangle only (positions quantised to 0.1 mm, so UV seams are closed).
  const canon = new Int32Array(n);
  const seen = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const k = `${Math.round(positions[i * 3]! * QUANT)},${Math.round(positions[i * 3 + 1]! * QUANT)},${Math.round(positions[i * 3 + 2]! * QUANT)}`;
    const c = seen.get(k);
    if (c === undefined) seen.set(k, i);
    canon[i] = c ?? i;
  }
  const edges = new Map<string, number>();
  for (let t = 0; t + 2 < tris; t += 3) {
    for (let e = 0; e < 3; e++) {
      const i = canon[at(t + e)]!, j = canon[at(t + (e + 1) % 3)]!;
      if (i === j) continue;
      const k = i < j ? `${i},${j}` : `${j},${i}`;
      edges.set(k, (edges.get(k) ?? 0) + 1);
    }
  }
  for (const [k, used] of edges) {
    if (used !== 1) continue;
    const [i, j] = k.split(',').map(Number) as [number, number];
    out.push(...pos(i), ...pos(j));
  }
  return { ends: Float32Array.from(out), count: out.length / 6 };
}

function hasCrossing(inner: ArrayLike<number>): boolean {
  let lo = false, hi = false;
  for (let i = 0; i < inner.length; i++) {
    const v = inner[i]!;
    if (v > -0.5 && v < 0.5) lo = true;
    else if (v >= 0.5) hi = true;
    if (lo && hi) return true;
  }
  return false;
}

/** Distance from p to the segment (a, b). */
function segmentDistanceSq(px: number, py: number, pz: number, e: Float32Array, o: number): number {
  const ax = e[o]!, ay = e[o + 1]!, az = e[o + 2]!;
  const bx = e[o + 3]! - ax, by = e[o + 4]! - ay, bz = e[o + 5]! - az;
  const l2 = bx * bx + by * by + bz * bz;
  let t = l2 > 1e-14 ? ((px - ax) * bx + (py - ay) * by + (pz - az) * bz) / l2 : 0;
  t = Math.min(1, Math.max(0, t));
  const dx = ax + bx * t - px, dy = ay + by * t - py, dz = az + bz * t - pz;
  return dx * dx + dy * dy + dz * dz;
}

/** A garment's hems as contact casters: its segments, band width (m) and strength (0–1). */
export interface HemCaster {
  segments: HemSegments;
  band: number;
  strength: number;
}

/** Contact band (m) of a fabric thickness (m): 0.5 cm at lycra (0.8 mm) … 2 cm at a coat (6 mm). */
export function contactBand(thickness: number): number {
  const t = Math.min(1, Math.max(0, (thickness - 0.0008) / (0.006 - 0.0008)));
  return 0.005 + 0.015 * t;
}

/** The darkening at distance d from a hem with this band (0 beyond the band). */
export function contactShade(d: number, band: number, strength: number): number {
  if (!(d < band)) return 0;
  const x = Math.max(0, d) / band;
  const s = 1 - x * x * (3 - 2 * x);
  return strength * s * s;
}

/**
 * Per query point (3 floats each) the strongest contact shade of the casters' hems. A uniform grid of the segments
 * (cell = the widest band) keeps it to the segments near each point.
 */
export function contactField(points: ArrayLike<number>, casters: readonly HemCaster[]): Float32Array {
  const n = Math.floor(points.length / 3);
  const out = new Float32Array(n);
  const live = casters.filter((c) => c.segments.count > 0 && c.band > 0 && c.strength > 0);
  if (!live.length) return out;
  const cell = Math.max(...live.map((c) => c.band));
  const grid = new Map<string, Array<[number, number]>>();
  const key = (x: number, y: number, z: number): string => `${x},${y},${z}`;
  live.forEach((c, ci) => {
    const e = c.segments.ends;
    for (let s = 0; s < c.segments.count; s++) {
      const o = s * 6;
      const lo = [0, 1, 2].map((k) => Math.floor((Math.min(e[o + k]!, e[o + 3 + k]!) - c.band) / cell));
      const hi = [0, 1, 2].map((k) => Math.floor((Math.max(e[o + k]!, e[o + 3 + k]!) + c.band) / cell));
      for (let x = lo[0]!; x <= hi[0]!; x++) for (let y = lo[1]!; y <= hi[1]!; y++) for (let z = lo[2]!; z <= hi[2]!; z++) {
        const k = key(x, y, z);
        let list = grid.get(k);
        if (!list) grid.set(k, (list = []));
        list.push([ci, o]);
      }
    }
  });
  for (let i = 0; i < n; i++) {
    const px = points[i * 3]!, py = points[i * 3 + 1]!, pz = points[i * 3 + 2]!;
    const list = grid.get(key(Math.floor(px / cell), Math.floor(py / cell), Math.floor(pz / cell)));
    if (!list) continue;
    let best = 0;
    for (const [ci, o] of list) {
      const c = live[ci]!;
      const d2 = segmentDistanceSq(px, py, pz, c.segments.ends, o);
      if (d2 >= c.band * c.band) continue;
      const v = contactShade(Math.sqrt(d2), c.band, c.strength);
      if (v > best) best = v;
    }
    out[i] = best;
  }
  return out;
}

/** Layer of a garment category for the overlap tie-break (higher = worn over). */
export function layerOf(category: string | undefined): number {
  switch (category) {
    case 'outer': return 3;
    case 'top': case 'full': case 'swim_top': case 'swim_full': return 2;
    case 'bottom': case 'swim_bottom': return 1;
    default: return -1;
  }
}

/** What the overlap selection needs of a worn garment (bind space). */
export interface OverlapGarment {
  id: string;
  category: string | undefined;
  positions: ArrayLike<number>;
  /** Rest gap of each vertex to the body (m). */
  gaps: ArrayLike<number>;
  segments: HemSegments;
  /** Rest gap of each hem segment's midpoint to the body (m). */
  hemGaps: ArrayLike<number>;
}

/** Hem points nearer than this to the other garment's fabric take part in the vote (m). */
export const OVERLAP_REACH = 0.03;

/**
 * Which garment pairs overlap: [outer id, inner id] for every A whose hems lie over B's fabric (≥ 60 % of A's hem
 * midpoints within reach of B stand further off the body than B there; 40–60 % falls back to the category order;
 * fewer than 6 hem points within reach = no contact). Footwear and accessories (layer −1) neither cast nor receive.
 */
export function selectOverlaps(garments: readonly OverlapGarment[]): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const grids = new Map<OverlapGarment, PointGrid>();
  const gridOf = (g: OverlapGarment): PointGrid => {
    let grid = grids.get(g);
    if (!grid) grids.set(g, (grid = pointGrid(g.positions, OVERLAP_REACH)));
    return grid;
  };
  for (const a of garments) {
    if (layerOf(a.category) < 0 || a.segments.count === 0) continue;
    for (const b of garments) {
      if (a === b || layerOf(b.category) < 0) continue;
      const grid = gridOf(b);
      let near = 0, over = 0;
      const e = a.segments.ends;
      for (let s = 0; s < a.segments.count; s++) {
        const mx = (e[s * 6]! + e[s * 6 + 3]!) / 2, my = (e[s * 6 + 1]! + e[s * 6 + 4]!) / 2, mz = (e[s * 6 + 2]! + e[s * 6 + 5]!) / 2;
        const bi = nearestPoint(grid, mx, my, mz, OVERLAP_REACH).index;
        if (bi < 0) continue;
        near++;
        if ((a.hemGaps[s] ?? 0) > (b.gaps[bi] ?? 0) + 0.001) over++;
      }
      if (near < 6) continue;
      const share = over / near;
      if (share >= 0.6 || (share >= 0.4 && layerOf(a.category) > layerOf(b.category))) out.push([a.id, b.id]);
    }
  }
  return out;
}

/** Midpoints of hem segments (3 floats each), e.g. to measure their gap to the body. */
export function segmentMidpoints(segments: HemSegments): Float32Array {
  const out = new Float32Array(segments.count * 3);
  const e = segments.ends;
  for (let s = 0; s < segments.count; s++) {
    for (let k = 0; k < 3; k++) out[s * 3 + k] = (e[s * 6 + k]! + e[s * 6 + 3 + k]!) / 2;
  }
  return out;
}

/** Points (3 floats each) in a uniform grid of `cell` metres, for nearest-point queries within one cell. */
interface PointGrid {
  cell: number;
  points: ArrayLike<number>;
  cells: Map<string, number[]>;
}

const cellKey = (x: number, y: number, z: number): string => `${x},${y},${z}`;

function pointGrid(points: ArrayLike<number>, cell: number): PointGrid {
  const cells = new Map<string, number[]>();
  const m = Math.floor(points.length / 3);
  for (let i = 0; i < m; i++) {
    const k = cellKey(Math.floor(points[i * 3]! / cell), Math.floor(points[i * 3 + 1]! / cell), Math.floor(points[i * 3 + 2]! / cell));
    let list = cells.get(k);
    if (!list) cells.set(k, (list = []));
    list.push(i);
  }
  return { cell, points, cells };
}

/** The nearest grid point within `reach` (≤ the grid's cell) of (x, y, z): its index (−1 = none) and squared distance. */
function nearestPoint(grid: PointGrid, x: number, y: number, z: number, reach: number): { index: number; d2: number } {
  const { cell, points, cells } = grid;
  const cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell);
  let best = reach * reach, index = -1;
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
    const list = cells.get(cellKey(cx + dx, cy + dy, cz + dz));
    if (!list) continue;
    for (const j of list) {
      const ex = points[j * 3]! - x, ey = points[j * 3 + 1]! - y, ez = points[j * 3 + 2]! - z;
      const d = ex * ex + ey * ey + ez * ez;
      if (d < best) {
        best = d;
        index = j;
      }
    }
  }
  return { index, d2: best };
}

/**
 * Rest gap of each point to the nearest body vertex (m, capped at `reach`), with a uniform grid over the body (both
 * in bind space).
 */
export function restGaps(points: ArrayLike<number>, body: ArrayLike<number>, reach = 0.04): Float32Array {
  const n = Math.floor(points.length / 3);
  const out = new Float32Array(n);
  const grid = pointGrid(body, reach);
  for (let i = 0; i < n; i++) out[i] = Math.sqrt(nearestPoint(grid, points[i * 3]!, points[i * 3 + 1]!, points[i * 3 + 2]!, reach).d2);
  return out;
}

/** Fabric thickness presets (m), mirroring `asset-pipeline/config/garments.json` `depth.thicknessMm` (CLOTH2). */
export const THICKNESS_M = { lycra: 0.0008, satin: 0.001, jersey: 0.0015, cotton: 0.0015, leather: 0.0015, denim: 0.0025, knit: 0.004, coat: 0.006 } as const;

/** Per-garment thickness overrides (config `garments[].thickness`). */
const GARMENT_THICKNESS: Readonly<Record<string, keyof typeof THICKNESS_M>> = { hoodie: 'knit', cardigan: 'knit', jacket: 'denim', coat: 'coat' };

/** A worn garment's fabric thickness (m) from its id and its look's fabric. */
export function garmentThickness(id: string, fabric: string): number {
  const bare = id.startsWith('garment.') ? id.slice('garment.'.length) : id;
  const preset = GARMENT_THICKNESS[bare];
  if (preset) return THICKNESS_M[preset];
  switch (fabric) {
    case 'wool': return THICKNESS_M.knit;
    case 'denim': return THICKNESS_M.denim;
    case 'satin': return THICKNESS_M.satin;
    case 'cotton': case 'jersey': case 'leather': case 'velvet': return THICKNESS_M.cotton;
    default: return THICKNESS_M.lycra;
  }
}
