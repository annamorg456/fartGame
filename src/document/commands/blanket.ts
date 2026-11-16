// Blanket commands (SPEC §28.2, BL1): edit cover, fold, side lifts, wrinkles, seed and the linen look. Slider and grip
// drags coalesce into one undo step; with Auto key on, every numeric change keys (autoKey.ts, rows/blanketRows.ts).
import type { TuckSides } from '../../blanket/cloth/tuck.ts';
import { type FabricId, isFabricId } from '../../blanket/fabrics.ts';
import { clampBlanketParam, CUTAWAY_SIDES, type CutawaySide } from '../../blanket/model.ts';
import type { Command } from '../store.ts';
import type { BlanketEntity, BlanketLook, Id } from '../types.ts';

export interface BlanketPatch {
  cover?: number;
  fold?: number;
  sideLiftL?: number;
  sideLiftR?: number;
  wrinkle?: number;
  leak?: number;
  seed?: number;
  look?: Partial<BlanketLook>;
  /** S3 (§29.8): over the whole pile (false removes the flag). */
  overPile?: boolean;
  /** BLQ2 (§44.2): fabric preset, tucked edges (merged per side) and the top sheet. */
  fabric?: FabricId;
  tuck?: Partial<TuckSides>;
  sheet?: boolean;
  /**
   * §49.2: the cloth bake window start (scene s; null or <= 0 removes it = 0), the cutaway amount (0–1; 0 removes it)
   * and the side it opens from (null removes it = 'r').
   */
  bakeFrom?: number | null;
  cutaway?: number;
  cutawaySide?: CutawaySide | null;
}

const UNIT_KEYS = ['cover', 'fold', 'sideLiftL', 'sideLiftR', 'wrinkle', 'leak'] as const;

/** Applies a patch to a blanket (pure; works on drafts). Values are clamped to their ranges (cover 0–1.25, else 0–1). */
export function applyBlanketPatch(blanket: BlanketEntity, patch: BlanketPatch): void {
  for (const key of UNIT_KEYS) {
    const v = patch[key];
    if (v !== undefined) blanket[key] = clampBlanketParam(key, v);
  }
  if (patch.seed !== undefined && Number.isFinite(patch.seed)) blanket.seed = Math.round(patch.seed);
  if (patch.overPile === true) blanket.overPile = true;
  else if (patch.overPile === false) delete blanket.overPile;
  if (patch.fabric !== undefined && isFabricId(patch.fabric)) blanket.fabric = patch.fabric;
  if (patch.tuck) {
    const next = { l: false, r: false, foot: false, ...blanket.tuck, ...patch.tuck };
    if (next.l || next.r || next.foot) blanket.tuck = next;
    else delete blanket.tuck;
  }
  if (patch.sheet === true) blanket.sheet = true;
  else if (patch.sheet === false) delete blanket.sheet;
  if (patch.look?.color !== undefined && /^#[0-9a-fA-F]{6}$/.test(patch.look.color)) blanket.look.color = patch.look.color;
  if (patch.look && 'textureId' in patch.look && patch.look.textureId !== undefined) blanket.look.textureId = patch.look.textureId;
  if (patch.bakeFrom === null || (patch.bakeFrom !== undefined && !(patch.bakeFrom > 0))) delete blanket.bakeFrom;
  else if (patch.bakeFrom !== undefined && Number.isFinite(patch.bakeFrom)) blanket.bakeFrom = Math.min(3600, patch.bakeFrom);
  if (patch.cutaway !== undefined) {
    const v = Number.isFinite(patch.cutaway) ? Math.min(1, Math.max(0, patch.cutaway)) : 0;
    if (v > 0) blanket.cutaway = v;
    else delete blanket.cutaway;
  }
  if (patch.cutawaySide === null) delete blanket.cutawaySide;
  else if (patch.cutawaySide !== undefined && CUTAWAY_SIDES.includes(patch.cutawaySide)) blanket.cutawaySide = patch.cutawaySide;
}

export const editBlanket: Command<{ ids: Id[]; patch: BlanketPatch; label: string; coalesce?: string }> = {
  type: 'blanket/edit',
  label: ({ label }) => label,
  coalesceKey: ({ coalesce }) => coalesce,
  apply: (doc, { ids, patch }) => {
    for (const id of ids) {
      const e = doc.entities[id];
      if (e?.kind === 'blanket') applyBlanketPatch(e, patch);
    }
  },
};
