// The blanket cutaway (SPEC §49.2, follow-up #45): for close-ups under the covers, the duvet (its hem binding and the
// top sheet too) is discarded beyond a vertical bed-space plane that moves from one edge of the mattress (the left
// +X or right −X side, or the foot) at 0 to the bed's centre line at 1, so a side camera sees in; what remains shows
// its inside (the blanket material is double-sided). Keyable `blanket.cutaway` (linear, 0–1, absent = 0) and the
// static `cutawaySide` (absent = 'r'). 0 is off: no plane, the material's flag uniform stays 0 (an exact identity).
// Pure: the plane maths, its CPU mirror of the shader test, and the "cutaway-only change" tests the cloth sampler uses
// (the cutaway never re-records a bake).
import type { EntityTracks } from '../animation/timeline/model.ts';
import { type BedSupport, type BlanketParams, type CutawaySide, clamp01, DEFAULT_CUTAWAY_SIDE } from './model.ts';

/** A bed-space plane (nx, ny, nz, d): a point p is cut away when n · p > d. */
export type CutPlane = readonly [number, number, number, number];

/** The cutaway amount of a blanket (clamped 0–1; absent or invalid = 0). */
export const cutawayOf = (blanket: { cutaway?: number | undefined }): number => clamp01(blanket.cutaway ?? 0);

/**
 * The cut plane for a cutaway amount (0–1) from a side of a support, or null when nothing is cut (amount 0).
 * Sides: the plane x = ±(width / 2)·(1 − amount) with the normal pointing out of that side; foot: z from the
 * mattress foot edge to the centre line (centerZ).
 */
export function cutawayPlane(support: BedSupport, amount: number, side: CutawaySide = DEFAULT_CUTAWAY_SIDE): CutPlane | null {
  const a = clamp01(amount);
  if (!(a > 0)) return null;
  if (side === 'foot') {
    const edge = support.length / 2;
    return [0, 0, 1, support.centerZ + edge * (1 - a)];
  }
  return [side === 'l' ? 1 : -1, 0, 0, (support.width / 2) * (1 - a)];
}

/** CPU mirror of the shader test: true when bed-space (x, y, z) is cut away by `plane` (null: never). */
export function isCutAway(plane: CutPlane | null, x: number, y: number, z: number): boolean {
  return plane !== null && plane[0] * x + plane[1] * y + plane[2] * z > plane[3];
}

/** Blanket fields and the param that never reach the cloth bake. */
const CUTAWAY_FIELDS: ReadonlySet<string> = new Set(['cutaway', 'cutawaySide']);
export const CUTAWAY_PARAM = 'blanket.cutaway';

/** Two versions of a blanket that differ in their cutaway fields only (by reference, structural sharing). */
export function cutawayOnly(a: BlanketParams, b: BlanketParams): boolean {
  const ra = a as unknown as Readonly<Record<string, unknown>>;
  const rb = b as unknown as Readonly<Record<string, unknown>>;
  for (const k of new Set([...Object.keys(ra), ...Object.keys(rb)])) {
    if (!CUTAWAY_FIELDS.has(k) && ra[k] !== rb[k]) return false;
  }
  return true;
}

/** Two versions of a blanket's track (absent = empty) that differ in their `blanket.cutaway` keys only. */
export function cutawayKeysOnly(a: EntityTracks | undefined, b: EntityTracks | undefined): boolean {
  const ta: EntityTracks = a ?? {};
  const tb: EntityTracks = b ?? {};
  for (const k of new Set([...Object.keys(ta), ...Object.keys(tb)]) as Set<keyof EntityTracks>) {
    if (ta[k] === tb[k]) continue;
    if (k !== 'params') return false;
    const pa = ta.params ?? {};
    const pb = tb.params ?? {};
    for (const id of new Set([...Object.keys(pa), ...Object.keys(pb)])) {
      if (id !== CUTAWAY_PARAM && pa[id] !== pb[id]) return false;
    }
  }
  return true;
}
