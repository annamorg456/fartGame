// PERF4 (SPEC §45.4): compact indexes for the smooth levels. Masked body cells and pair-masked inner garments were
// culled only in the vertex shader (every hidden vertex still ran in the main pass and every shadow render); a compact
// index leaves out every triangle whose three vertices the materials hide, in the original order, so what is drawn is
// the same. The level geometry's `maskCell` values are grouped once into slots (distinct cells), so a new outfit costs
// one test per distinct cell and one pass over the index. Pure: no three.js.

/** The distinct cells of a level geometry's vertices and each vertex's slot among them. */
export interface CellSlots {
  /** Distinct cell values (rounded), in order of first appearance. */
  cells: Float64Array;
  /** Slot (index into `cells`) of every vertex. */
  slot: Uint32Array;
}

export function cellSlots(cells: ArrayLike<number>): CellSlots {
  const slotOf = new Map<number, number>();
  const distinct: number[] = [];
  const slot = new Uint32Array(cells.length);
  for (let v = 0; v < cells.length; v++) {
    const cell = Math.round(cells[v] ?? 0);
    let s = slotOf.get(cell);
    if (s === undefined) {
      s = distinct.length;
      distinct.push(cell);
      slotOf.set(cell, s);
    }
    slot[v] = s;
  }
  return { cells: Float64Array.from(distinct), slot };
}

/** Hidden flag (1) per slot; reuses `into` when it has the right length. */
export function hiddenSlots(slots: CellSlots, hidden: (cell: number) => boolean, into?: Uint8Array): Uint8Array {
  const out = into && into.length === slots.cells.length ? into : new Uint8Array(slots.cells.length);
  for (let s = 0; s < slots.cells.length; s++) out[s] = hidden(slots.cells[s]!) ? 1 : 0;
  return out;
}

export const anyHidden = (flags: Uint8Array): boolean => flags.includes(1);

export function sameFlags(a: Uint8Array | null, b: Uint8Array): boolean {
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * The index without the triangles whose three vertices are hidden (the shader moves hidden vertices outside the clip
 * volume, so such a triangle never drew; one with a visible vertex still did and stays), order preserved.
 */
export function compactTriangles(index: ArrayLike<number>, slot: Uint32Array, hidden: Uint8Array): Uint32Array {
  const out = new Uint32Array(index.length - (index.length % 3));
  let n = 0;
  for (let t = 0; t + 2 < index.length; t += 3) {
    const a = index[t]!, b = index[t + 1]!, c = index[t + 2]!;
    if (hidden[slot[a]!] && hidden[slot[b]!] && hidden[slot[c]!]) continue;
    out[n++] = a;
    out[n++] = b;
    out[n++] = c;
  }
  return out.slice(0, n);
}
