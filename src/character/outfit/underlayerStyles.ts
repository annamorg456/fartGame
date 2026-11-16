// Underlayer styles (SWIM2, SPEC §40.4, §6.2 rule 5): each character picks the style of its always-worn lowest layer.
// Every style is its own generated piece of the body build (asset-pipeline/config/regions/<sex>.json, listed in
// body.meta.json `garments` with `style`); absent choices resolve to the defaults (sports top + classic brief for
// women, boxer briefs for men), so old documents keep their underlayer. Choosing a style never removes the underlayer:
// a style always resolves to a piece (rule 5). Pure data and functions, unit-tested.
import type { Sex } from '../body/params.ts';

export const UNDER_TOP_IDS = ['sports', 'bralette', 'triangle'] as const;
export type UnderTopId = (typeof UNDER_TOP_IDS)[number];
export const UNDER_BOTTOM_IDS = ['classic', 'bikini', 'high_cut', 'cheeky', 'thong', 'boxer_briefs', 'trunks', 'briefs', 'cheeky_briefs'] as const;
export type UnderBottomId = (typeof UNDER_BOTTOM_IDS)[number];

export interface UnderlayerStyle<T extends string = string> {
  style: T;
  label: string;
  /** Underlayer piece id in body.meta.json (file `<id>.glb` next to body.glb, manifest key `garment.<id>`). */
  garmentId: string;
  region: 'under_upper' | 'under_lower';
}

const top = (style: UnderTopId, label: string, garmentId: string): UnderlayerStyle<UnderTopId> => ({ style, label, garmentId, region: 'under_upper' });
const bottom = (style: UnderBottomId, label: string, garmentId: string): UnderlayerStyle<UnderBottomId> => ({ style, label, garmentId, region: 'under_lower' });

/** Styles per sex, in picker order; the first of each list is the default. Men have no top underlayer (§6.2). */
export const UNDERLAYER_STYLES: Record<Sex, { top: Array<UnderlayerStyle<UnderTopId>>; bottom: Array<UnderlayerStyle<UnderBottomId>> }> = {
  female: {
    top: [top('sports', 'Sports top', 'underlayer_top'), top('bralette', 'Bralette', 'underlayer_bralette'), top('triangle', 'Triangle bra', 'underlayer_triangle')],
    bottom: [
      bottom('classic', 'Classic brief', 'underlayer_briefs'), bottom('bikini', 'Bikini brief', 'underlayer_bikini'),
      bottom('high_cut', 'High-cut', 'underlayer_highcut'), bottom('cheeky', 'Cheeky', 'underlayer_cheeky'), bottom('thong', 'Thong', 'underlayer_thong'),
    ],
  },
  male: {
    top: [],
    bottom: [
      bottom('boxer_briefs', 'Boxer briefs', 'underlayer_boxers'), bottom('trunks', 'Trunks', 'underlayer_trunks'),
      bottom('briefs', 'Briefs', 'underlayer_mbriefs'), bottom('cheeky_briefs', 'Cheeky briefs', 'underlayer_mcheeky'), bottom('thong', 'Thong', 'underlayer_mthong'),
    ],
  },
};

/** The character's underlayer choice as stored in the document (`CharacterEntity.underlayer`, styles only). */
export interface UnderlayerChoice {
  top?: UnderTopId;
  bottom?: UnderBottomId;
}

export interface ResolvedUnderlayer {
  top: UnderlayerStyle<UnderTopId> | null;
  bottom: UnderlayerStyle<UnderBottomId>;
}

/**
 * The pieces a character wears: the chosen style when the sex has it, else the default. `available` (the piece ids of
 * the installed body build) falls back to the default when a style's piece is missing (an older build).
 */
export function resolveUnderlayer(sex: Sex, choice: UnderlayerChoice | undefined, available?: ReadonlySet<string>): ResolvedUnderlayer {
  const styles = UNDERLAYER_STYLES[sex];
  const has = (s: UnderlayerStyle): boolean => !available || available.has(s.garmentId);
  const pick = <T extends string>(list: Array<UnderlayerStyle<T>>, id: T | undefined): UnderlayerStyle<T> | null =>
    list.find((s) => s.style === id && has(s)) ?? list[0] ?? null;
  const bottomStyle = pick(styles.bottom, choice?.bottom);
  if (!bottomStyle) throw new Error(`No underlayer bottom for ${sex}`);
  return { top: pick(styles.top, choice?.top), bottom: bottomStyle };
}

/** Piece ids worn by a character (top first when there is one). */
export function underlayerPieceIds(sex: Sex, choice: UnderlayerChoice | undefined, available?: ReadonlySet<string>): string[] {
  const r = resolveUnderlayer(sex, choice, available);
  return [...(r.top ? [r.top.garmentId] : []), r.bottom.garmentId];
}

/** Every underlayer piece id of a sex (the default ones first). */
export const allUnderlayerPieceIds = (sex: Sex): string[] =>
  [...UNDERLAYER_STYLES[sex].top, ...UNDERLAYER_STYLES[sex].bottom].map((s) => s.garmentId);

/** Piece ids worn by default (old documents, new characters). */
export const defaultUnderlayerPieceIds = (sex: Sex): string[] => underlayerPieceIds(sex, undefined);

/** Drops unknown styles and styles of the other sex (a stored choice of a character whose sex changed keeps working). */
export function normalizeUnderlayerChoice(sex: Sex, choice: UnderlayerChoice | undefined): UnderlayerChoice {
  const styles = UNDERLAYER_STYLES[sex];
  const out: UnderlayerChoice = {};
  if (choice?.top && styles.top.some((s) => s.style === choice.top)) out.top = choice.top;
  if (choice?.bottom && styles.bottom.some((s) => s.style === choice.bottom)) out.bottom = choice.bottom;
  return out;
}
