// What a swapped outfit means for the character (SPEC §6.2, §6.4): which underlayer pieces are drawn (rule 5), the
// body cells to hide (drawn underlayer + worn garments), the footwear lift, and the pair-mask bits of the worn outer
// layers (outerwear over tops, hats over hair, B8). Pure; CharacterRuntime applies the result.
import type { GarmentSlotInfo } from '../../assets/manifest.ts';
import type { Sex } from '../body/params.ts';
import { hatBits, outerBits } from './pairMasks.ts';
import { COVERED_BY, effectiveBare, type UnderlayerPiece, underlayerState } from './underlayer.ts';

export interface OutfitFrame {
  /** Underlayer pieces to draw. */
  underlayer: string[];
  /** Body cells to hide. */
  hiddenCells: Set<number>;
  /** Metres the footwear soles lift the character. */
  lift: number;
  /** Worn outerwear bits (inner garments cull what they cover). */
  outerBits: number;
  /** Worn hat bits (the hair culls what they cover). */
  hatBits: number;
  /** BARE1: the top underlayer is taken off and nothing covers the upper body (the smooth-chest shapes are on). */
  bareTop: boolean;
}

export function outfitFrame(
  worn: readonly string[],
  slotOf: (id: string) => GarmentSlotInfo | undefined,
  sex: Sex,
  pieces: readonly UnderlayerPiece[],
  cellsOf: (id: string) => readonly number[] | undefined,
  bare?: ReadonlySet<string>,
): OutfitFrame {
  const regions = new Set<string>();
  let lift = 0;
  const slots = worn.map((id) => slotOf(id));
  for (const slot of slots) {
    for (const region of slot?.occupies ?? []) regions.add(region);
    lift = Math.max(lift, slot?.lift?.[sex] ?? 0);
  }
  const bareNow = bare && effectiveBare(bare);
  const state = underlayerState(pieces, regions, bareNow);
  const hiddenCells = new Set(state.hiddenCells);
  for (const id of worn) for (const cell of cellsOf(id) ?? []) hiddenCells.add(cell);
  const bareTop = !!bareNow?.has('under_upper') && !(COVERED_BY.under_upper ?? []).some((r) => regions.has(r));
  return { underlayer: state.visible, hiddenCells, lift, outerBits: outerBits(slots), hatBits: hatBits(slots), bareTop };
}
