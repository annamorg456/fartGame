// Triangle cells for body masking (SPEC §6.4). The pipeline gives every body vertex a cell id: vertices hidden by the
// same set of garments share a cell, and each garment lists the cells it hides. A triangle may be culled for a garment
// only when all three of its vertices are hidden by that garment, so a triangle's own cell is the **intersection** of
// its vertices' garment sets. Triangles whose intersection matches no vertex cell get new runtime cells; this keeps
// the triangles inside a garment hidden even where two garments' coverage borders cross (B7, many garments).

export interface TriangleCells {
  /** Runtime cell per triangle (0 = hidden by nothing). */
  triangles: Uint32Array;
  /** Owner key (garment id) → runtime cells it hides. */
  hides: Map<string, number[]>;
  /** Number of runtime cells, including cell 0. */
  count: number;
}

/**
 * `vertexCells`: the pipeline cell id per vertex; `owners`: garment key → pipeline cells it hides. Pipeline cells keep
 * their ids; intersections that are not pipeline cells are appended.
 */
export function triangleCells(index: ArrayLike<number>, vertexCells: ArrayLike<number>, owners: ReadonlyMap<string, readonly number[]>): TriangleCells {
  const keys = [...owners.keys()];
  // Garment set of every pipeline cell, as a sorted list of owner indices.
  const setOf = new Map<number, number[]>();
  keys.forEach((key, k) => {
    for (const cell of owners.get(key) ?? []) {
      let list = setOf.get(cell);
      if (!list) setOf.set(cell, (list = []));
      list.push(k);
    }
  });
  const idOf = new Map<string, number>([['', 0]]);
  const sets: number[][] = [[]];
  for (const [cell, list] of setOf) {
    idOf.set(list.join(','), cell);
    sets[cell] = list;
  }
  let next = Math.max(0, ...setOf.keys()) + 1;
  for (let c = 0; c < next; c++) sets[c] ??= [];

  const memo = new Map<string, number>();
  const triangles = new Uint32Array(index.length / 3);
  for (let t = 0; t < triangles.length; t++) {
    const a = vertexCells[index[t * 3]!]!;
    const b = vertexCells[index[t * 3 + 1]!]!;
    const c = vertexCells[index[t * 3 + 2]!]!;
    if (a === b && a === c) {
      triangles[t] = a;
      continue;
    }
    const memoKey = `${a}|${b}|${c}`;
    let cell = memo.get(memoKey);
    if (cell === undefined) {
      const sb = new Set(setOf.get(b) ?? []);
      const sc = new Set(setOf.get(c) ?? []);
      const common = (setOf.get(a) ?? []).filter((k) => sb.has(k) && sc.has(k));
      const key = common.join(',');
      cell = idOf.get(key);
      if (cell === undefined) {
        cell = next++;
        idOf.set(key, cell);
        sets[cell] = common;
      }
      memo.set(memoKey, cell);
    }
    triangles[t] = cell;
  }

  const hides = new Map<string, number[]>(keys.map((key) => [key, []]));
  sets.forEach((list, cell) => {
    for (const k of list) hides.get(keys[k]!)!.push(cell);
  });
  return { triangles, hides, count: next };
}
