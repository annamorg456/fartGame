// Which characters are near each other (FLESH1 contacts, PERF6 SPEC §45.6): a uniform grid of cell size `radius`
// over the characters' centers, then the exact distance test, instead of testing every pair. A character without a
// center (no pelvis capsule) counts as near everyone, as before. Pure: no three.js.

export type Center = readonly [number, number, number];

const cellKey = (x: number, y: number, z: number): string => `${x},${y},${z}`;
/** No usable center: near everyone (a NaN distance never passed the old `> radius` skip either). */
const loose = (c: Center | null): boolean => !c || !Number.isFinite(c[0]) || !Number.isFinite(c[1]) || !Number.isFinite(c[2]);

/**
 * For every id, the other ids whose centers lie within `radius` of its own (Math.hypot, the test contactCandidates
 * made per pair), in the map's order.
 */
export function nearbyCharacters<K>(centers: ReadonlyMap<K, Center | null>, radius: number): Map<K, Set<K>> {
  const out = new Map<K, Set<K>>();
  const grid = new Map<string, K[]>();
  const free: K[] = [];
  // A hair over the radius, so two centers within it are never two cells apart through rounding.
  const size = Math.max(radius, 1e-6) * (1 + 1e-9);
  for (const [id, c] of centers) {
    out.set(id, new Set());
    if (loose(c)) {
      free.push(id);
      continue;
    }
    const p = c!;
    const key = cellKey(Math.floor(p[0] / size), Math.floor(p[1] / size), Math.floor(p[2] / size));
    const list = grid.get(key);
    if (list) list.push(id);
    else grid.set(key, [id]);
  }
  for (const [id, c] of centers) {
    const set = out.get(id)!;
    for (const other of free) if (other !== id) set.add(other);
    if (loose(c)) {
      for (const other of centers.keys()) if (other !== id) set.add(other);
      continue;
    }
    const p = c!;
    const ix = Math.floor(p[0] / size);
    const iy = Math.floor(p[1] / size);
    const iz = Math.floor(p[2] / size);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          for (const other of grid.get(cellKey(ix + dx, iy + dy, iz + dz)) ?? []) {
            if (other === id) continue;
            const o = centers.get(other)!;
            if (Math.hypot(o[0] - p[0], o[1] - p[1], o[2] - p[2]) <= radius) set.add(other);
          }
        }
      }
    }
  }
  return out;
}
