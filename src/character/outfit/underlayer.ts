// Underlayer rule (SPEC §6.2 rule 5, §6.6): the underlayer is never an outfit item. Each underlayer piece is drawn
// only where its region is not covered by another garment. B7: a piece that is not drawn no longer hides the skin
// under it (a bikini top is smaller than the sports top); the covering garment hides its own cells. Follow-up #34: a
// piece taken off (`bare`) is not drawn either; the body under it has no anatomical detail (§6.6).
import { UNDERLAYER_COVERED_BY } from './rules.ts';

export interface UnderlayerPiece {
  id: string;
  /** 'under_upper' or 'under_lower'. */
  region: string;
  hidesCells: readonly number[];
}

const NONE: ReadonlySet<string> = new Set();

/**
 * Follow-up #34: a bare top waited for BARE1 (the base bust had a pointed apex, which the underlayer hid). BARE1 turns
 * on smooth-dome shapes while the chest is bare (`OutfitFrame.bareTop`), so `bare` on `under_upper` applies now.
 */
export const BARE_TOP_READY = true;

/** The bare regions that apply now. */
export function effectiveBare(bare: Iterable<string>): Set<string> {
  return new Set([...bare].filter((r) => r !== 'under_upper' || BARE_TOP_READY));
}

/** Regions of worn garments that cover each underlayer region (§6.2 rule 5). */
export const COVERED_BY = UNDERLAYER_COVERED_BY;

export interface UnderlayerState {
  /** Underlayer pieces to draw. */
  visible: string[];
  /** Body cells hidden by the drawn underlayer pieces. */
  hiddenCells: number[];
}

/** Follow-up #34: `bare` regions (pieces taken off) are not drawn either, so the body shows there. */
export function underlayerState(pieces: readonly UnderlayerPiece[], occupiedRegions: ReadonlySet<string>, bare: ReadonlySet<string> = NONE): UnderlayerState {
  const drawn = pieces.filter((p) => !bare.has(p.region) && !(COVERED_BY[p.region] ?? []).some((r) => occupiedRegions.has(r)));
  const hiddenCells = [...new Set(drawn.flatMap((p) => p.hidesCells))].sort((a, b) => a - b);
  return { visible: drawn.map((p) => p.id), hiddenCells };
}
