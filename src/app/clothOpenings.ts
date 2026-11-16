// Where each blanket's baked cloth opens (SPEC §44.2, BLQ2): the opening events of its current bake (openings.ts),
// published by the bake manager (viewport/cloth/clothBakes.ts) while the bake matches the document and cleared after
// an edit that can affect the cloth. The trapped-gas releases (coverState.ts) use them where they exist, BL3's derived
// releases otherwise. §49.2 (follow-up #45): with the scene seconds the bake covers, so the derived (value) openings
// still apply before and after its window. No React.
import type { ClothOpening } from '../blanket/cloth/openings.ts';
import type { Id } from '../document/types.ts';

/** §49.2: the scene seconds a bake covers (its openings are only known there). */
export interface ClothRange {
  from: number;
  to: number;
}

const openings = new Map<Id, readonly ClothOpening[]>();
const ranges = new Map<Id, ClothRange>();
let version = 0;

/** Sets (or with null clears) a blanket's cloth openings and the range its bake covers (absent: from 0 to the end). */
export function setClothOpenings(id: Id, list: readonly ClothOpening[] | null, range?: ClothRange): void {
  if (list === null) {
    ranges.delete(id);
    if (!openings.delete(id)) return;
  } else {
    openings.set(id, list);
    if (range) ranges.set(id, range);
    else ranges.delete(id);
  }
  version++;
}

/** Clears every blanket's openings (an edit made every bake stale). */
export function clearClothOpenings(): void {
  if (openings.size === 0) return;
  openings.clear();
  ranges.clear();
  version++;
}

/** A blanket's cloth openings, or null while it has no current bake. */
export const clothOpeningsOf = (id: Id): readonly ClothOpening[] | null => openings.get(id) ?? null;

/** §49.2: the scene seconds a blanket's current bake covers, or null (no bake, or the whole timeline). */
export const clothRangeOf = (id: Id): ClothRange | null => ranges.get(id) ?? null;

/** Changes whenever any blanket's openings change (cache key). */
export const clothOpeningsVersion = (): number => version;
