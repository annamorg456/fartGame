// Outline normals (ANIME4, SPEC §46.5): the direction an inverted hull pushes each vertex. Vertices that share a
// position (UV seams, hard edges, split normals) get one normal, the average of the distinct normals there, so the
// hull never cracks open along a seam or a hard edge. Positions are matched with a quantized position hash (relative
// to the geometry's size). Without a normal attribute the area-weighted face normals are used. The smooth levels of
// SMOOTH1 need none of this: their stencil pass gives one normal per welded cage vertex (one texel), already continuous.
// Pure, React-free; the viewport stores the result as the attribute `ssOutlineNormal` (viewport/style/hulls.ts).

export const OUTLINE_NORMAL_ATTRIBUTE = 'ssOutlineNormal';

/** Relative position tolerance (of the bounding box diagonal) under which two vertices count as one. */
const WELD_TOLERANCE = 1e-6;
/** Two normals closer than this (dot) count as the same one (a seam duplicate adds nothing). */
const SAME_NORMAL = 0.9999;

type Numbers = ArrayLike<number>;

function diagonal(positions: Numbers, count: number): number {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < count; i++) {
    const x = positions[i * 3]!, y = positions[i * 3 + 1]!, z = positions[i * 3 + 2]!;
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (z < z0) z0 = z;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
    if (z > z1) z1 = z;
  }
  return count > 0 ? Math.hypot(x1 - x0, y1 - y0, z1 - z0) : 0;
}

/** Pure: groups vertices by quantized position; returns each vertex's group and the group count. */
export function weldGroups(positions: Numbers, count: number): { group: Int32Array; groups: number } {
  const step = Math.max(diagonal(positions, count) * WELD_TOLERANCE, 1e-9);
  const ids = new Map<string, number>();
  const group = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    const key = `${Math.round(positions[i * 3]! / step)},${Math.round(positions[i * 3 + 1]! / step)},${Math.round(positions[i * 3 + 2]! / step)}`;
    let id = ids.get(key);
    if (id === undefined) ids.set(key, (id = ids.size));
    group[i] = id;
  }
  return { group, groups: ids.size };
}

/** Area-weighted face normals summed per vertex (no normal attribute). */
function faceNormals(positions: Numbers, count: number, index: Numbers | null): Float32Array {
  const out = new Float32Array(count * 3);
  const triangles = index ? Math.floor(index.length / 3) : Math.floor(count / 3);
  for (let t = 0; t < triangles; t++) {
    const a = index ? index[t * 3]! : t * 3, b = index ? index[t * 3 + 1]! : t * 3 + 1, c = index ? index[t * 3 + 2]! : t * 3 + 2;
    const ax = positions[a * 3]!, ay = positions[a * 3 + 1]!, az = positions[a * 3 + 2]!;
    const ux = positions[b * 3]! - ax, uy = positions[b * 3 + 1]! - ay, uz = positions[b * 3 + 2]! - az;
    const vx = positions[c * 3]! - ax, vy = positions[c * 3 + 1]! - ay, vz = positions[c * 3 + 2]! - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const v of [a, b, c]) {
      out[v * 3]! += nx;
      out[v * 3 + 1]! += ny;
      out[v * 3 + 2]! += nz;
    }
  }
  return out;
}

/**
 * Pure: one outline normal per vertex (unit length; a vertex whose welded normals cancel out keeps its own). `normals`
 * is the geometry's normal attribute (null = area-weighted face normals from `index` or the triangle list).
 */
export function computeOutlineNormals(positions: Numbers, normals: Numbers | null, count: number, index: Numbers | null = null): Float32Array {
  const own = normals ?? faceNormals(positions, count, index);
  const { group, groups } = weldGroups(positions, count);
  const sum = new Float32Array(groups * 3);
  // The distinct normals already added per group (seam duplicates are counted once).
  const seen: number[][] = new Array<number[]>(groups);
  for (let i = 0; i < count; i++) {
    let nx = own[i * 3]!, ny = own[i * 3 + 1]!, nz = own[i * 3 + 2]!;
    const len = Math.hypot(nx, ny, nz);
    if (!(len > 1e-12)) continue;
    nx /= len;
    ny /= len;
    nz /= len;
    const g = group[i]!;
    const list = (seen[g] ??= []);
    let duplicate = false;
    for (let k = 0; k < list.length; k += 3) {
      if (list[k]! * nx + list[k + 1]! * ny + list[k + 2]! * nz > SAME_NORMAL) {
        duplicate = true;
        break;
      }
    }
    if (duplicate) continue;
    list.push(nx, ny, nz);
    sum[g * 3]! += nx;
    sum[g * 3 + 1]! += ny;
    sum[g * 3 + 2]! += nz;
  }
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const g = group[i]!;
    let x = sum[g * 3]!, y = sum[g * 3 + 1]!, z = sum[g * 3 + 2]!;
    let len = Math.hypot(x, y, z);
    if (!(len > 1e-6)) {
      x = own[i * 3]!;
      y = own[i * 3 + 1]!;
      z = own[i * 3 + 2]!;
      len = Math.hypot(x, y, z);
    }
    if (len > 1e-12) {
      out[i * 3] = x / len;
      out[i * 3 + 1] = y / len;
      out[i * 3 + 2] = z / len;
    }
  }
  return out;
}
