// Garment catalog for the outfit rules and the Clothes tab (SPEC §6.1): manifest `slot` info → GarmentRule, and the
// UI sections. Plain data, no React.
import type { AssetEntry } from '../../assets/manifest.ts';
import type { Sex } from '../body/params.ts';
import type { Catalog, GarmentCategory, GarmentRule } from './rules.ts';
import type { UnderRegion } from '../../document/types.ts';
import { BARE_TOP_READY } from './underlayer.ts';

export interface GarmentSource {
  get(id: string): AssetEntry | undefined;
}

export function garmentRule(entry: AssetEntry): GarmentRule | undefined {
  if (entry.type !== 'garment' || !entry.slot) return undefined;
  const { category, occupies, requires, sexes } = entry.slot;
  return { id: entry.id, name: entry.name, category, occupies, ...(requires ? { requires } : {}), sexes };
}

export const garmentCatalog = (source: GarmentSource): Catalog => (id) => {
  const entry = source.get(id);
  return entry ? garmentRule(entry) : undefined;
};

export interface ClothesSection {
  key: string;
  label: string;
  categories: GarmentCategory[];
  /** Label of the "nothing" tile. */
  empty: string;
  /** Several items at once (bikini top + bottom). */
  multi?: boolean;
  /** Follow-up #34: the underlayer piece a "Bare" tile takes off (Top and Bottom). */
  bare?: UnderRegion;
}

/** Clothes tab sections, in order. Sections without installed garments are listed as coming later. */
export const CLOTHES_SECTIONS: readonly ClothesSection[] = [
  { key: 'top', label: 'Top', categories: ['top'], empty: 'Underlayer', ...(BARE_TOP_READY ? { bare: 'under_upper' as const } : {}) },
  { key: 'bottom', label: 'Bottom', categories: ['bottom'], empty: 'Underlayer', bare: 'under_lower' },
  { key: 'full', label: 'Full body', categories: ['full'], empty: 'None' },
  { key: 'outer', label: 'Outerwear', categories: ['outer'], empty: 'None' },
  { key: 'swim', label: 'Swimwear', categories: ['swim_top', 'swim_bottom', 'swim_full'], empty: 'None', multi: true },
  { key: 'footwear', label: 'Footwear', categories: ['footwear'], empty: 'Barefoot' },
  { key: 'accessory', label: 'Accessories', categories: ['accessory'], empty: 'None', multi: true },
];

/** BARE1: the region a section's "Bare" tile takes off for one sex (men have no top underlayer: no Bare tile there). */
export function sectionBare(section: ClothesSection, sex: Sex): UnderRegion | undefined {
  return section.bare === 'under_upper' && sex === 'male' ? undefined : section.bare;
}

/** Installed garments of a section for one sex, in manifest order. */
export function sectionGarments(entries: readonly AssetEntry[], section: ClothesSection, sex: Sex): AssetEntry[] {
  return entries.filter((e) => e.slot && section.categories.includes(e.slot.category) && e.slot.sexes.includes(sex));
}
