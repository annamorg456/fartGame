// Body masking, strategy A (SPEC §6.4 fallback): rebuild the index buffer without hidden triangles.
// A triangle is hidden only when all three of its vertices lie in hidden cells, so the ring of triangles along a
// garment hem always stays visible (no gaps).

export function maskedIndex(index: ArrayLike<number>, cells: ArrayLike<number>, hidden: ReadonlySet<number>): Uint32Array {
  const out = new Uint32Array(index.length);
  let n = 0;
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t]!;
    const b = index[t + 1]!;
    const c = index[t + 2]!;
    if (hidden.has(cells[a]!) && hidden.has(cells[b]!) && hidden.has(cells[c]!)) continue;
    out[n++] = a;
    out[n++] = b;
    out[n++] = c;
  }
  return out.slice(0, n);
}

/**
 * Per-triangle cell: the vertices' common cell when all three agree, otherwise 0 (a border triangle, never hidden).
 * Equivalent to the maskedIndex rule as long as cell 0 is never hidden.
 */
export function triangleCells(index: ArrayLike<number>, cells: ArrayLike<number>): Uint16Array {
  const out = new Uint16Array(index.length / 3);
  for (let t = 0; t < out.length; t++) {
    const a = cells[index[t * 3]!]!;
    out[t] = a === cells[index[t * 3 + 1]!] && a === cells[index[t * 3 + 2]!] ? a : 0;
  }
  return out;
}
