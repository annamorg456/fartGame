import { describe, expect, it } from 'vitest';
import {
  type Catalog, clearCategory, coveredUnderlayer, equip, equipBlocker, type GarmentCategory, type GarmentRule, normalizeOutfit,
  occupiedRegions, type Outfit, unequip, wornIn,
} from './rules.ts';

type Kind = GarmentCategory | 'acc_head' | 'acc_eyes';

const OCCUPIES: Record<Kind, string[]> = {
  top: ['upper'], bottom: ['lower'], full: ['upper', 'lower'], swim_top: ['swim_upper'], swim_bottom: ['swim_lower'],
  swim_full: ['swim_upper', 'swim_lower'], outer: ['outer'], footwear: ['feet'], accessory: ['acc_neck'],
  acc_head: ['acc_head'], acc_eyes: ['acc_eyes'],
};

function rule(kind: Kind, n: number): GarmentRule {
  const category: GarmentCategory = kind === 'acc_head' || kind === 'acc_eyes' ? 'accessory' : kind;
  return {
    id: `garment.${kind}${n}`, name: `${kind} ${n}`, category, occupies: OCCUPIES[kind],
    ...(kind === 'outer' ? { requires: ['upper'] } : {}), sexes: ['female', 'male'],
  };
}

const KINDS: Kind[] = ['top', 'bottom', 'full', 'swim_top', 'swim_bottom', 'swim_full', 'outer', 'footwear', 'acc_head', 'acc_eyes'];
const RULES = new Map(KINDS.flatMap((k) => [rule(k, 1), rule(k, 2)]).map((r) => [r.id, r]));
const catalog: Catalog = (id) => RULES.get(id);
const id = (kind: Kind, n = 1): string => `garment.${kind}${n}`;
const outfit = (...ids: string[]): Outfit => ({ items: ids.map((assetId) => ({ assetId })) });
const ids = (o: Outfit): string[] => o.items.map((i) => i.assetId);

/** The state that wears an item of `kind` (outerwear needs a top under it). */
const wearing = (kind: Kind): Outfit => (kind === 'outer' ? outfit(id('top'), id('outer')) : outfit(id(kind)));

// Expected result of wearing A (rows) and then equipping a second item of kind B (columns):
//   k = A stays and B is added, r = A is removed and B is added, b = B is refused (A stays).
// Columns: top bottom full swim_top swim_bottom swim_full outer footwear acc_head acc_eyes
const TABLE: Record<Kind, string> = {
  top: /*         */ 'r k r r r r k k k k',
  bottom: /*      */ 'k r r r r r b k k k',
  full: /*        */ 'r r r r r r k k k k',
  swim_top: /*    */ 'r r r r k r b k k k',
  swim_bottom: /* */ 'r r r k r r b k k k',
  swim_full: /*   */ 'r r r r r r b k k k',
  outer: /*       */ 'k k k r r r r k k k',
  footwear: /*    */ 'k k k k k k b r k k',
  acc_head: /*    */ 'k k k k k k b k r k',
  acc_eyes: /*    */ 'k k k k k k b k k r',
  accessory: '',
};

describe('equip: every category pair (SPEC §6.2)', () => {
  for (const a of KINDS) {
    const row = TABLE[a].split(' ');
    KINDS.forEach((b, col) => {
      const expected = row[col];
      it(`${a} then ${b}: ${expected === 'k' ? 'both worn' : expected === 'r' ? `${a} removed` : `${b} refused`}`, () => {
        const before = wearing(a);
        const incoming = id(b, 2);
        const result = equip(before, incoming, catalog);
        if (expected === 'b') {
          expect(result.blocked).toBe('Add a top first');
          expect(result.outfit).toBe(before);
          return;
        }
        expect(result.blocked).toBeUndefined();
        expect(ids(result.outfit)).toContain(incoming);
        expect(ids(result.outfit).includes(id(a))).toBe(expected === 'k');
        expect(result.removed.includes(id(a))).toBe(expected === 'r');
        if (expected === 'r') expect(result.notice).toMatch(/^Removed /);
        // Never two items on one region.
        const seen = new Set<string>();
        for (const item of result.outfit.items) for (const r of catalog(item.assetId)?.occupies ?? []) {
          expect(seen.has(r)).toBe(false);
          seen.add(r);
        }
      });
    });
  }
});

describe('acceptance scenarios (BATCHES B7 §2)', () => {
  it('bikini top removes top and bottom, and the lower underlayer shows', () => {
    const result = equip(outfit(id('top'), id('bottom'), id('footwear')), id('swim_top'), catalog);
    expect(ids(result.outfit)).toEqual([id('footwear'), id('swim_top')]);
    expect(result.removed).toEqual([id('top'), id('bottom')]);
    expect(result.notice).toContain('swimwear and regular clothes');
    const covered = coveredUnderlayer(occupiedRegions(result.outfit, catalog));
    expect(covered.has('under_upper')).toBe(true);
    expect(covered.has('under_lower')).toBe(false);
  });

  it('then jeans remove the bikini; a shirt removes the rest of the swimwear', () => {
    const jeans = equip(outfit(id('swim_top'), id('swim_bottom')), id('bottom'), catalog);
    expect(ids(jeans.outfit)).toEqual([id('bottom')]);
    expect(jeans.removed).toEqual([id('swim_top'), id('swim_bottom')]);
    const shirt = equip(outfit(id('swim_full')), id('top'), catalog);
    expect(ids(shirt.outfit)).toEqual([id('top')]);
  });

  it('one-piece removes top and bottom; swim trunks remove the t-shirt', () => {
    expect(ids(equip(outfit(id('top'), id('bottom')), id('swim_full'), catalog).outfit)).toEqual([id('swim_full')]);
    expect(ids(equip(outfit(id('top')), id('swim_bottom'), catalog).outfit)).toEqual([id('swim_bottom')]);
  });

  it('outerwear needs a top, and leaves with it', () => {
    expect(equipBlocker(outfit(), rule('outer', 1), catalog)).toBe('Add a top first');
    expect(equip(outfit(id('bottom')), id('outer'), catalog).blocked).toBe('Add a top first');
    const off = unequip(outfit(id('top'), id('outer')), id('top'), catalog);
    expect(ids(off.outfit)).toEqual([]);
    expect(off.removed).toEqual([id('outer')]);
    expect(off.notice).toContain('needs a top');
    // A full-body item also carries outerwear; swapping the top for another keeps the jacket.
    expect(ids(equip(outfit(id('full')), id('outer'), catalog).outfit)).toEqual([id('full'), id('outer')]);
    expect(ids(equip(outfit(id('top'), id('outer')), id('top', 2), catalog).outfit)).toEqual([id('outer'), id('top', 2)]);
  });
});

describe('underlayer (rule 5) and housekeeping', () => {
  it('the underlayer is never an item: removing everything leaves an empty outfit, both underlayer pieces drawn', () => {
    let current = outfit(id('top'), id('bottom'), id('footwear'));
    for (const item of [...current.items]) current = unequip(current, item.assetId, catalog).outfit;
    expect(current.items).toEqual([]);
    expect(coveredUnderlayer(occupiedRegions(current, catalog)).size).toBe(0);
  });

  it('swimwear and full-body items cover the right underlayer regions', () => {
    expect([...coveredUnderlayer(new Set(['swim_lower']))]).toEqual(['under_lower']);
    expect([...coveredUnderlayer(new Set(['upper', 'lower']))].sort()).toEqual(['under_lower', 'under_upper']);
  });

  it('equipping a worn item is a no-op; unknown ids are refused and kept when already worn', () => {
    const worn = outfit(id('top'));
    expect(equip(worn, id('top'), catalog)).toEqual({ outfit: worn, removed: [] });
    expect(equip(worn, 'garment.missing', catalog).blocked).toBeDefined();
    expect(ids(equip(outfit('garment.missing'), id('top'), catalog).outfit)).toEqual(['garment.missing', id('top')]);
  });

  it('refuses garments for the other sex', () => {
    const female = new Map(RULES);
    female.set('garment.skirt', { id: 'garment.skirt', name: 'Skirt', category: 'bottom', occupies: ['lower'], sexes: ['female'] });
    const result = equip(outfit(), 'garment.skirt', (x) => female.get(x), 'male');
    expect(result.blocked).toBe('Not available for this character');
  });

  it('clearCategory removes a category with its dependents; wornIn finds the item', () => {
    const worn = outfit(id('top'), id('outer'), id('bottom'));
    expect(wornIn(worn, ['top', 'full'], catalog)).toBe(id('top'));
    const cleared = clearCategory(worn, ['top', 'full'], catalog);
    expect(ids(cleared.outfit)).toEqual([id('bottom')]);
    expect(cleared.removed).toEqual([id('outer')]);
    expect(wornIn(cleared.outfit, ['top'], catalog)).toBeNull();
  });

  it('normalizeOutfit drops duplicates and resolves conflicts from a hand-edited file', () => {
    const messy = outfit(id('top'), id('top'), id('top', 2), id('swim_bottom'), id('outer'), id('bottom'));
    // top → top2 replaces it → swim bottom removes top2 → outerwear refused (no top) → bottom removes the swimwear.
    expect(ids(normalizeOutfit(messy, catalog))).toEqual([id('bottom')]);
    const kept = normalizeOutfit(outfit(id('top'), id('outer'), id('footwear'), 'garment.missing'), catalog);
    expect(ids(kept)).toEqual([id('top'), id('outer'), id('footwear'), 'garment.missing']);
  });
});
