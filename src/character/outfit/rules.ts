// Outfit rules (SPEC §6.1, §6.2): pure functions over plain data, exhaustively unit-tested (rules.test.ts).
// The rules engine works on regions only; categories exist for the UI and for the swimwear/regular exclusivity.
// The underlayer is not an outfit item: it is always worn, can never be removed, and is drawn wherever its region is
// not covered (rule 5, `coveredUnderlayer`).

import type { UnderRegion } from '../../document/types.ts';
import type { GarmentLook } from '../materials/garmentLook.ts';

export type GarmentCategory =
  | 'top' | 'bottom' | 'full' | 'swim_top' | 'swim_bottom' | 'swim_full' | 'outer' | 'footwear' | 'accessory';

/** What the rules need to know about a garment (from its manifest `slot`). */
export interface GarmentRule {
  id: string;
  name: string;
  category: GarmentCategory;
  /** Regions it occupies: upper, lower, swim_upper, swim_lower, outer, feet, or an accessory sub-socket. */
  occupies: readonly string[];
  /** Regions that must be filled first (outerwear: `upper`). */
  requires?: readonly string[];
  sexes?: readonly string[];
}

export interface OutfitItem {
  /** Manifest id, e.g. 'garment.tshirt'. */
  assetId: string;
  /** B8: colors, pattern and fabric chosen by the user (kept through the rules; see materials/garmentLook.ts). */
  look?: GarmentLook;
}

export interface Outfit {
  items: OutfitItem[];
  /** Follow-up #34: underlayer pieces taken off (OutfitState.bare). */
  bare?: UnderRegion[];
}

export type Catalog = (assetId: string) => GarmentRule | undefined;

export interface OutfitChange {
  outfit: Outfit;
  /** Items removed automatically (asset ids), in outfit order. */
  removed: string[];
  /** Why something was removed or refused, for a toast. */
  notice?: string;
  /** Set when the request was refused (the outfit is unchanged). */
  blocked?: string;
}

export const EMPTY_OUTFIT: Outfit = { items: [] };

const SWIM: ReadonlySet<GarmentCategory> = new Set(['swim_top', 'swim_bottom', 'swim_full']);
const REGULAR: ReadonlySet<GarmentCategory> = new Set(['top', 'bottom', 'full', 'outer']);
/** Rule 2: equipping a top, bottom or full-body item removes swimwear (outerwear needs a top, so it never comes first). */
const REMOVES_SWIM: ReadonlySet<GarmentCategory> = new Set(['top', 'bottom', 'full']);

export const isSwimwear = (category: GarmentCategory): boolean => SWIM.has(category);

/** Every region occupied by the outfit's known items. */
export function occupiedRegions(outfit: Outfit, catalog: Catalog): Set<string> {
  const regions = new Set<string>();
  for (const item of outfit.items) for (const r of catalog(item.assetId)?.occupies ?? []) regions.add(r);
  return regions;
}

/** Regions the outerwear needs: missing ones (empty = allowed). */
export function missingRequirements(outfit: Outfit, garment: GarmentRule, catalog: Catalog): string[] {
  const regions = occupiedRegions(outfit, catalog);
  return (garment.requires ?? []).filter((r) => !regions.has(r));
}

/** Tooltip for a garment that cannot be equipped yet, or null. */
export function equipBlocker(outfit: Outfit, garment: GarmentRule, catalog: Catalog, sex?: string): string | null {
  if (sex && garment.sexes && !garment.sexes.includes(sex)) return 'Not available for this character';
  if (missingRequirements(outfit, garment, catalog).includes('upper')) return 'Add a top first';
  return missingRequirements(outfit, garment, catalog).length > 0 ? 'Add the required garment first' : null;
}

function names(ids: readonly string[], catalog: Catalog): string {
  const list = ids.map((id) => catalog(id)?.name ?? id);
  return list.length <= 1 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

/** Rule 4 cascade: items whose required regions are no longer filled are removed too. */
function dropUnmet(items: OutfitItem[], catalog: Catalog): { items: OutfitItem[]; dropped: string[] } {
  let current = items;
  const dropped: string[] = [];
  for (;;) {
    const regions = occupiedRegions({ items: current }, catalog);
    const unmet = current.filter((item) => (catalog(item.assetId)?.requires ?? []).some((r) => !regions.has(r)));
    if (unmet.length === 0) return { items: current, dropped };
    dropped.push(...unmet.map((u) => u.assetId));
    current = current.filter((item) => !unmet.includes(item));
  }
}

/**
 * Equips a garment (SPEC §6.2):
 * 1. removes every item that shares a region with it;
 * 2. swimwear removes tops, bottoms, full-body items and outerwear; tops, bottoms and full-body items remove swimwear;
 * 3. full-body items replace top and bottom (through rule 1), and a top or bottom replaces a full-body item;
 * 4. outerwear needs a top or full-body item (refused otherwise), and leaves when its top leaves;
 * 6. a garment for the other sex is refused.
 * Unknown items (missing from the catalog) are kept as they are.
 */
export function equip(outfit: Outfit, assetId: string, catalog: Catalog, sex?: string): OutfitChange {
  const garment = catalog(assetId);
  if (!garment) return { outfit, removed: [], blocked: 'This garment is not installed', notice: 'This garment is not installed' };
  if (outfit.items.some((i) => i.assetId === assetId)) return { outfit, removed: [] };
  const blocker = equipBlocker(outfit, garment, catalog, sex);
  if (blocker) return { outfit, removed: [], blocked: blocker, notice: blocker };

  const regions = new Set(garment.occupies);
  let swimSwap = false;
  const kept: OutfitItem[] = [];
  for (const item of outfit.items) {
    const other = catalog(item.assetId);
    if (!other) {
      kept.push(item);
      continue;
    }
    if (other.occupies.some((r) => regions.has(r))) continue;
    const swimConflict = (isSwimwear(garment.category) && REGULAR.has(other.category))
      || (REMOVES_SWIM.has(garment.category) && isSwimwear(other.category));
    if (swimConflict) {
      swimSwap = true;
      continue;
    }
    kept.push(item);
  }
  const { items, dropped } = dropUnmet([...kept, { assetId }], catalog);
  const removed = [...outfit.items.filter((i) => !kept.includes(i)).map((i) => i.assetId), ...dropped];
  if (removed.length === 0) return { outfit: { items }, removed };
  const reason = swimSwap ? ': swimwear and regular clothes don’t mix' : dropped.length > 0 ? ' (it needs a top)' : '';
  return { outfit: { items }, removed, notice: `Removed ${names(removed, catalog)}${reason}` };
}

/** Takes a garment off; outerwear that loses its top goes with it (rule 4). The underlayer is never an item. */
export function unequip(outfit: Outfit, assetId: string, catalog: Catalog): OutfitChange {
  if (!outfit.items.some((i) => i.assetId === assetId)) return { outfit, removed: [] };
  const { items, dropped } = dropUnmet(outfit.items.filter((i) => i.assetId !== assetId), catalog);
  return dropped.length > 0
    ? { outfit: { items }, removed: dropped, notice: `Removed ${names(dropped, catalog)} too (it needs a top)` }
    : { outfit: { items }, removed: [] };
}

/** Removes every item of a UI category (the "Underlayer" / "None" / "Barefoot" tile). */
export function clearCategory(outfit: Outfit, categories: readonly GarmentCategory[], catalog: Catalog): OutfitChange {
  let current: OutfitChange = { outfit, removed: [] };
  for (const item of outfit.items) {
    const rule = catalog(item.assetId);
    if (!rule || !categories.includes(rule.category) || !current.outfit.items.some((i) => i.assetId === item.assetId)) continue;
    const next = unequip(current.outfit, item.assetId, catalog);
    current = { outfit: next.outfit, removed: [...current.removed, ...next.removed], notice: next.notice ?? current.notice };
  }
  return current;
}

/** The item worn in a UI category (first match), or null. */
export function wornIn(outfit: Outfit, categories: readonly GarmentCategory[], catalog: Catalog): string | null {
  return outfit.items.find((i) => {
    const rule = catalog(i.assetId);
    return rule ? categories.includes(rule.category) : false;
  })?.assetId ?? null;
}

/**
 * Rule 5: the underlayer regions covered by the outfit. `under_upper` is covered by `upper` or `swim_upper`,
 * `under_lower` by `lower` or `swim_lower`; uncovered underlayer pieces are drawn.
 */
export const UNDERLAYER_COVERED_BY: Readonly<Record<string, readonly string[]>> = {
  under_upper: ['upper', 'swim_upper'],
  under_lower: ['lower', 'swim_lower'],
};

export function coveredUnderlayer(regions: ReadonlySet<string>): Set<string> {
  const covered = new Set<string>();
  for (const [under, by] of Object.entries(UNDERLAYER_COVERED_BY)) if (by.some((r) => regions.has(r))) covered.add(under);
  return covered;
}

/**
 * Cleans an outfit loaded from a file: drops duplicates, then re-equips the items in order with the rules, so an
 * edited file can never hold two tops or swimwear with jeans. Unknown items are kept.
 */
export function normalizeOutfit(outfit: Outfit, catalog: Catalog): Outfit {
  let current: Outfit = EMPTY_OUTFIT;
  for (const item of outfit.items) {
    if (current.items.some((i) => i.assetId === item.assetId)) continue;
    if (!catalog(item.assetId)) {
      current = { items: [...current.items, { assetId: item.assetId }] };
      continue;
    }
    current = equip(current, item.assetId, catalog).outfit;
  }
  // Looks survive the cleaning (B8): each kept item gets the look it had.
  return {
    items: current.items.map((kept) => {
      const look = outfit.items.find((i) => i.assetId === kept.assetId)?.look;
      return look ? { assetId: kept.assetId, look } : { assetId: kept.assetId };
    }),
  };
}
