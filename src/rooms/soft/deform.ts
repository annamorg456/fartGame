// Soft furniture deformation (SPEC §43.8, QR8): the body proxies (CLIP1's capsules) press into cushions, mattresses,
// pillows and bean bags. Per soft vertex (regions.ts gives its limit and softness), in the piece's own space:
//   inside a capsule (signed distance s < 0): moved onto the capsule surface along the capsule normal, by at most the
//     vertex's limit; vertices deeper than 10–16 cm inside are another part of the piece and fade out (like FLESH1)
//   outside, within the ring (2 cm + 1.5 press): lifted along the rest normal (averaged over the vertices sharing the
//     position, so seams stay closed) by a bulge 6.75 u (1 − u)², sized from the
//     press like FLESH1 (bulge = BULGE × press² / (1.125 ring)) but smaller: foam compresses more than it displaces
//   normals: dented vertices turn toward the capsule, bulge vertices tilt by the bulge slope
// Seated and lying bodies sink by their weight (seatSink), so they press into the rest surface; after a body leaves,
// a canonical imprint of it (sit / lie) recovers over a few seconds (recovery): a pure function of the document and the
// time, so scrubbing and rendering match. Pure: no three.js.
import { KIND_RECOVERY, KIND_SINK, type SoftKind } from './regions.ts';

export type Vec3 = [number, number, number];

/** A body part pressing (piece space): a capsule (a = b for a sphere), scaled by `amount` (1 live, < 1 recovering). */
export interface SoftPrimitive {
  a: Vec3;
  b: Vec3;
  radius: number;
  amount: number;
}

/** Most primitives a piece takes per frame (the deepest ones). */
export const MAX_SOFT_PRIMITIVES = 24;
/** Bulge share of a volume-preserving one (foam compresses). */
export const BULGE = 0.45;
/** Inside depth over which a vertex fades out of a contact (another part of the piece, m). */
const DEEP: [number, number] = [0.1, 0.16];
/** Seconds after a body leaves until its imprint is gone (at recovery speed 1). */
export const RECOVERY_WINDOW = 4;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** A body's weight factor from the shape sliders (1 = the neutral body; height³ × weight and a little muscle). */
export function bodyMass(body: { height?: number; weight?: number; muscle?: number; hips?: number }): number {
  const h = Number.isFinite(body.height) && body.height! > 0 ? body.height! : 1;
  const w = clamp(body.weight ?? 0, -1, 1);
  const m = clamp(body.muscle ?? 0, -1, 1);
  const hips = clamp(body.hips ?? 0, -1, 1);
  return clamp(h ** 3 * (1 + 0.45 * w + 0.08 * m + 0.05 * hips), 0.45, 1.9);
}

/**
 * How far a body sinks into a soft support (m): the kind's sink × softness × the piece amount × mass^0.75 (the foam
 * stiffens as it compresses, so twice the weight sinks less than twice as deep).
 */
export function seatSink(kind: SoftKind, softness: number, mass: number, amount = 1): number {
  if (!(softness > 0) || !(amount > 0)) return 0;
  return KIND_SINK[kind] * clamp(softness, 0, 1) * amount * Math.max(0, mass) ** 0.75;
}

/**
 * How much of a dent is left `u` seconds after the body left (1 → 0): a fast spring-back and a slow tail, gone at the
 * end of the window (RECOVERY_WINDOW / speed). 1 for u ≤ 0.
 */
export function recovery(u: number, speed = 1): number {
  if (!(u > 0)) return 1;
  const x = u * speed;
  if (x >= RECOVERY_WINDOW) return 0;
  const curve = 0.55 * Math.exp(-x / 0.3) + 0.45 * Math.exp(-x / 1.4);
  return curve * (1 - smoothstep(RECOVERY_WINDOW - 1, RECOVERY_WINDOW, x));
}

/** The recovery window of a kind (s). */
export const recoveryWindow = (kind: SoftKind): number => RECOVERY_WINDOW / KIND_RECOVERY[kind];

/** Closest point on segment ab to p, written into `out`; returns its squared distance. */
function closest(a: Vec3, b: Vec3, px: number, py: number, pz: number, out: Vec3): number {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const l2 = abx * abx + aby * aby + abz * abz;
  let t = l2 > 0 ? ((px - a[0]) * abx + (py - a[1]) * aby + (pz - a[2]) * abz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  out[0] = a[0] + abx * t;
  out[1] = a[1] + aby * t;
  out[2] = a[2] + abz * t;
  const dx = px - out[0];
  const dy = py - out[1];
  const dz = pz - out[2];
  return dx * dx + dy * dy + dz * dz;
}

/** The soft vertices of one mesh (piece space). */
export interface SoftMeshData {
  /** Vertex ids with a limit > 0. */
  ids: Uint32Array;
  /** xyz per vertex (all vertices, rest). */
  rest: Float32Array;
  normals: Float32Array;
  /** Per vertex (all vertices): deepest dent (m, at amount 1) and bulge softness. */
  limit: Float32Array;
  soft: Float32Array;
  /**
   * Bulge direction per vertex: the mean normal of every vertex at the same position, so the copies along hard edges
   * and UV seams move together (bulging each along its own normal opened cracks).
   */
  bulgeDirs: Float32Array;
  /** Largest limit of the mesh (m). */
  maxLimit: number;
  /** Uniform grid over the soft vertices (cell → ids). */
  grid: Map<number, number[]>;
  cell: number;
}

const GRID_BIAS = 512;
const cellKey = (x: number, y: number, z: number): number => ((x + GRID_BIAS) * 1024 + (y + GRID_BIAS)) * 1024 + (z + GRID_BIAS);

/** Builds the vertex grid of a mesh's soft vertices. */
export function softMeshData(rest: Float32Array, normals: Float32Array, limit: Float32Array, soft: Float32Array, cell = 0.08): SoftMeshData {
  const ids: number[] = [];
  const grid = new Map<number, number[]>();
  const sums = new Map<string, [number, number, number]>();
  const q = (v: number): number => Math.round(v * 1e5);
  const keyOf = (i: number): string => `${q(rest[i * 3]!)},${q(rest[i * 3 + 1]!)},${q(rest[i * 3 + 2]!)}`;
  let maxLimit = 0;
  for (let i = 0; i < limit.length; i++) {
    if (!(limit[i]! > 0)) continue;
    ids.push(i);
    if (limit[i]! > maxLimit) maxLimit = limit[i]!;
    const weld = keyOf(i);
    const sum = sums.get(weld) ?? [0, 0, 0];
    sum[0] += normals[i * 3]!;
    sum[1] += normals[i * 3 + 1]!;
    sum[2] += normals[i * 3 + 2]!;
    sums.set(weld, sum);
    const key = cellKey(Math.floor(rest[i * 3]! / cell), Math.floor(rest[i * 3 + 1]! / cell), Math.floor(rest[i * 3 + 2]! / cell));
    let list = grid.get(key);
    if (!list) grid.set(key, (list = []));
    list.push(i);
  }
  const bulgeDirs = new Float32Array(rest.length);
  for (const i of ids) {
    const sum = sums.get(keyOf(i))!;
    const l = Math.hypot(sum[0], sum[1], sum[2]);
    const n = l > 1e-6 ? [sum[0] / l, sum[1] / l, sum[2] / l] : [normals[i * 3]!, normals[i * 3 + 1]!, normals[i * 3 + 2]!];
    bulgeDirs.set(n, i * 3);
  }
  return { ids: Uint32Array.from(ids), rest, normals, limit, soft, bulgeDirs, maxLimit, grid, cell };
}

/** Per-mesh scratch state between frames (the vertices moved last time, reset first). */
export interface SoftDeformState {
  touched: number[];
  stamp: Int32Array;
  frame: number;
}

export const softDeformState = (vertexCount: number): SoftDeformState => ({ touched: [], stamp: new Int32Array(vertexCount), frame: 0 });

const C: Vec3 = [0, 0, 0];

/** The ring width and bulge amplitude of a primitive pressing `press` deep. */
export function bulgeOf(press: number): { ring: number; amplitude: number } {
  const ring = 0.02 + 1.5 * press;
  return { ring, amplitude: (BULGE * press * press) / (1.125 * ring) };
}

/**
 * Deforms one soft mesh: writes positions and normals (piece space, same layout as `data.rest`) of the vertices the
 * primitives reach, and puts the ones moved last frame back to rest. `amount` scales every limit (the prop's setting).
 * Returns the number of vertices that moved.
 */
export function deformSoftMesh(data: SoftMeshData, prims: readonly SoftPrimitive[], amount: number, positions: Float32Array, normals: Float32Array, state: SoftDeformState): number {
  for (const i of state.touched) {
    for (let k = 0; k < 3; k++) {
      positions[i * 3 + k] = data.rest[i * 3 + k]!;
      normals[i * 3 + k] = data.normals[i * 3 + k]!;
    }
  }
  state.touched.length = 0;
  if (!(amount > 0) || prims.length === 0) return 0;
  state.frame++;
  const frame = state.frame;
  const candidates: number[] = [];
  const cell = data.cell;
  const reach = 0.02 + 1.5 * data.maxLimit * amount + 0.01;
  for (const p of prims) {
    const lo = [0, 1, 2].map((k) => Math.floor((Math.min(p.a[k]!, p.b[k]!) - p.radius - reach) / cell));
    const hi = [0, 1, 2].map((k) => Math.floor((Math.max(p.a[k]!, p.b[k]!) + p.radius + reach) / cell));
    for (let x = lo[0]!; x <= hi[0]!; x++) {
      for (let y = lo[1]!; y <= hi[1]!; y++) {
        for (let z = lo[2]!; z <= hi[2]!; z++) {
          const list = data.grid.get(cellKey(x, y, z));
          if (!list) continue;
          for (const i of list) {
            if (state.stamp[i] === frame) continue;
            state.stamp[i] = frame;
            candidates.push(i);
          }
        }
      }
    }
  }
  if (candidates.length === 0) return 0;
  // Pass 1: dents (the deepest primitive wins) and each primitive's press depth.
  const press = new Float32Array(prims.length);
  const push = new Float32Array(candidates.length);
  const dir = new Float32Array(candidates.length * 3);
  for (let c = 0; c < candidates.length; c++) {
    const i = candidates[c]!;
    const px = data.rest[i * 3]!;
    const py = data.rest[i * 3 + 1]!;
    const pz = data.rest[i * 3 + 2]!;
    const limit = data.limit[i]! * amount;
    for (let k = 0; k < prims.length; k++) {
      const p = prims[k]!;
      const d2 = closest(p.a, p.b, px, py, pz, C);
      if (d2 >= p.radius * p.radius) continue;
      const d = Math.sqrt(d2);
      const inside = p.radius - d;
      const fade = 1 - smoothstep(DEEP[0], DEEP[1], inside);
      if (fade <= 0) continue;
      const dent = Math.min(inside, limit) * fade;
      const value = dent * p.amount;
      if (dent > press[k]!) press[k] = dent;
      if (value <= push[c]!) continue;
      push[c] = value;
      if (d > 1e-6) {
        dir[c * 3] = (px - C[0]) / d;
        dir[c * 3 + 1] = (py - C[1]) / d;
        dir[c * 3 + 2] = (pz - C[2]) / d;
      } else {
        dir[c * 3] = 0;
        dir[c * 3 + 1] = -1;
        dir[c * 3 + 2] = 0;
      }
    }
  }
  // Pass 2: write dents, or bulges around the pressing primitives.
  let moved = 0;
  for (let c = 0; c < candidates.length; c++) {
    const i = candidates[c]!;
    const o = i * 3;
    const px = data.rest[o]!;
    const py = data.rest[o + 1]!;
    const pz = data.rest[o + 2]!;
    const nx = data.normals[o]!;
    const ny = data.normals[o + 1]!;
    const nz = data.normals[o + 2]!;
    const amountDent = push[c]!;
    if (amountDent > 1e-5) {
      const dx = dir[c * 3]!;
      const dy = dir[c * 3 + 1]!;
      const dz = dir[c * 3 + 2]!;
      positions[o] = px + dx * amountDent;
      positions[o + 1] = py + dy * amountDent;
      positions[o + 2] = pz + dz * amountDent;
      // The dented surface faces the capsule (−dir).
      const f = smoothstep(0, 0.004, amountDent) * 0.85;
      let mx = nx + (-dx - nx) * f;
      let my = ny + (-dy - ny) * f;
      let mz = nz + (-dz - nz) * f;
      const l = Math.hypot(mx, my, mz) || 1;
      mx /= l;
      my /= l;
      mz /= l;
      normals[o] = mx;
      normals[o + 1] = my;
      normals[o + 2] = mz;
      state.touched.push(i);
      moved++;
      continue;
    }
    const soft = data.soft[i]!;
    if (!(soft > 0)) continue;
    let lift = 0;
    let tx = 0;
    let ty = 0;
    let tz = 0;
    for (let k = 0; k < prims.length; k++) {
      const depth = press[k]!;
      if (!(depth > 0.001)) continue;
      const p = prims[k]!;
      const d = Math.sqrt(closest(p.a, p.b, px, py, pz, C)) - p.radius;
      const { ring, amplitude } = bulgeOf(depth);
      if (d < 0 || d >= ring) continue;
      const u = d / ring;
      const a = amplitude * soft * p.amount;
      lift += a * 6.75 * u * (1 - u) * (1 - u);
      // Slope of the bulge along the direction away from the primitive (tangent to the surface).
      const slope = (a * 6.75 * (1 - u) * (1 - 3 * u)) / ring;
      let ax = px - C[0];
      let ay = py - C[1];
      let az = pz - C[2];
      const dn = ax * nx + ay * ny + az * nz;
      ax -= nx * dn;
      ay -= ny * dn;
      az -= nz * dn;
      const al = Math.hypot(ax, ay, az);
      if (al > 1e-6) {
        tx += (ax / al) * slope;
        ty += (ay / al) * slope;
        tz += (az / al) * slope;
      }
    }
    if (lift <= 1e-5) continue;
    positions[o] = px + data.bulgeDirs[o]! * lift;
    positions[o + 1] = py + data.bulgeDirs[o + 1]! * lift;
    positions[o + 2] = pz + data.bulgeDirs[o + 2]! * lift;
    let mx = nx - tx;
    let my = ny - ty;
    let mz = nz - tz;
    const l = Math.hypot(mx, my, mz) || 1;
    mx /= l;
    my /= l;
    mz /= l;
    normals[o] = mx;
    normals[o + 1] = my;
    normals[o + 2] = mz;
    state.touched.push(i);
    moved++;
  }
  return moved;
}

/**
 * How far a point on a soft surface is pushed down by the primitives (m, ≥ 0): the blanket's floor over a dented
 * mattress. `limit` is the surface's dent limit there.
 */
export function dentAt(p: Vec3, prims: readonly SoftPrimitive[], limit: number): number {
  let best = 0;
  for (const q of prims) {
    const d2 = closest(q.a, q.b, p[0], p[1], p[2], C);
    if (d2 >= q.radius * q.radius) continue;
    const inside = q.radius - Math.sqrt(d2);
    const v = Math.min(inside, limit) * q.amount * (1 - smoothstep(DEEP[0], DEEP[1], inside));
    if (v > best) best = v;
  }
  return best;
}

/**
 * The imprint a seated body leaves (anchor frame: x left, y up, z forward, origin on the seat surface; m): glutes and
 * thighs `depth` below the surface. Scaled by the body's height factor `s`.
 */
export function sitImprint(s: number, depth: number): SoftPrimitive[] {
  const out: SoftPrimitive[] = [];
  const rg = 0.085 * s;
  const rt = 0.07 * s;
  for (const x of [1, -1]) {
    out.push({ a: [x * 0.075 * s, rg - depth, -0.03 * s], b: [x * 0.075 * s, rg - depth, -0.03 * s], radius: rg, amount: 1 });
    out.push({ a: [x * 0.09 * s, rt - depth * 0.7, 0.03 * s], b: [x * 0.1 * s, rt - depth * 0.35, 0.36 * s], radius: rt, amount: 1 });
  }
  return out;
}

/**
 * The imprint a lying body leaves (frame as sitImprint, origin under the pelvis): pelvis and back along `head` (a
 * horizontal unit vector toward the head), `depth` deep; the head on its support at height `headY` (frame y of the
 * pillow top, or null without one), `headSink` into it.
 */
export function lieImprint(s: number, depth: number, head: Vec3, headY: number | null, headSink: number): SoftPrimitive[] {
  const along = (k: number, y: number, r: number): SoftPrimitive => {
    const p: Vec3 = [head[0] * k * s, y, head[2] * k * s];
    return { a: p, b: p, radius: r, amount: 1 };
  };
  const rp = 0.12 * s;
  const rb = 0.13 * s;
  const rh = 0.09 * s;
  const back = along(0.12, rb - depth, rb);
  back.b = [head[0] * 0.42 * s, rb - depth * 0.8, head[2] * 0.42 * s];
  const out = [along(0, rp - depth, rp), back];
  out.push(headY === null ? along(0.66, rh - depth * 0.6, rh) : along(0.66, headY - headSink + rh, rh));
  return out;
}
