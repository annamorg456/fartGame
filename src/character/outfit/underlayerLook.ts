// Underlayer looks and choices (SWIM2, SPEC §40.4): pure helpers over `CharacterEntity.underlayer` (styles from
// underlayerStyles.ts plus a swim look). `look` styles both pieces; `bottomLook`, when present (even empty), styles the
// bottom on its own: that is the "matching set off" state. An absent or empty look keeps the piece's own material (the
// generated GLB colour with the CLOTH1 lycra weave), exactly as before SWIM2. Unit-tested in underlayerLook.test.ts.
import type { UnderlayerParams } from '../../document/types.ts';
import type { Sex } from '../body/params.ts';
import { type GarmentLook, type LookDefaults, patchLook } from '../materials/garmentLook.ts';
import { normalizeUnderlayerChoice, type UnderBottomId, type UnderTopId } from './underlayerStyles.ts';

/** Look patch (`null` resets a field), as the look editors send it. */
export type UnderlayerLookPatch = { [K in keyof GarmentLook]?: GarmentLook[K] | null };

/** Which look a change edits: both pieces (matching set on), the top or the bottom alone (matching set off). */
export type UnderlayerLookTarget = 'both' | 'top' | 'bottom';

/**
 * The generated underlayer colour of each sex (body.meta.json `garments[].color`, asset-pipeline/config/regions). The
 * runtime uses the meta colour; the editor shows this one before a look exists.
 */
export const UNDERLAYER_DEFAULT_COLOR: Record<Sex, string> = { female: '#4b5567', male: '#2e3442' };

/** Defaults a stored underlayer look resolves over: the piece colour, matte lycra, plain. */
export const underlayerLookDefaults = (color: string): LookDefaults => ({ color, fabric: 'lycra', pattern: 'plain' });

const isEmpty = (look: GarmentLook | undefined): boolean => !look || Object.keys(look).length === 0;

/** The stored look of the piece in `region` (`under_upper` / `under_lower`); undefined = the piece's own material. */
export function pieceLook(underlayer: UnderlayerParams | undefined, region: string): GarmentLook | undefined {
  const look = region === 'under_lower' && underlayer?.bottomLook !== undefined ? underlayer.bottomLook : underlayer?.look;
  return isEmpty(look) ? undefined : look;
}

/** Matching set: one look for both pieces (no separate bottom look). */
export const isMatchingSet = (underlayer: UnderlayerParams | undefined): boolean => underlayer?.bottomLook === undefined;

/** The look a target edits now. */
export function targetLook(underlayer: UnderlayerParams | undefined, target: UnderlayerLookTarget): GarmentLook | undefined {
  return target === 'bottom' && underlayer?.bottomLook !== undefined ? underlayer.bottomLook : underlayer?.look;
}

const cleanLook = (look: GarmentLook | undefined): GarmentLook | undefined => (look ? patchLook(undefined, look) : undefined);

/**
 * A valid stored value: styles of the character's sex only (others are dropped, the piece falls back to the default),
 * validated looks (`bottomLook` stays, even empty, while the matching set is off); undefined when nothing is left.
 */
export function cleanUnderlayer(sex: Sex, underlayer: UnderlayerParams | undefined): UnderlayerParams | undefined {
  if (!underlayer) return undefined;
  const out: UnderlayerParams = { ...normalizeUnderlayerChoice(sex, underlayer) };
  const look = cleanLook(underlayer.look);
  if (look) out.look = look;
  if (underlayer.bottomLook !== undefined) out.bottomLook = cleanLook(underlayer.bottomLook) ?? {};
  return Object.keys(out).length > 0 ? out : undefined;
}

/** The value with a new top or bottom style (`undefined` = the default). */
export function withUnderlayerStyle(
  underlayer: UnderlayerParams | undefined, part: 'top' | 'bottom', style: UnderTopId | UnderBottomId | undefined,
): UnderlayerParams {
  const next: UnderlayerParams = { ...underlayer };
  if (part === 'top') {
    if (style) next.top = style as UnderTopId;
    else delete next.top;
  } else if (style) next.bottom = style as UnderBottomId;
  else delete next.bottom;
  return next;
}

/** The value with a look change on `target` ('reset' clears that look). */
export function withUnderlayerLook(
  underlayer: UnderlayerParams | undefined, target: UnderlayerLookTarget, patch: UnderlayerLookPatch | 'reset',
): UnderlayerParams {
  const next: UnderlayerParams = { ...underlayer };
  if (target === 'bottom' && next.bottomLook !== undefined) {
    next.bottomLook = patch === 'reset' ? {} : patchLook(next.bottomLook, patch) ?? {};
    return next;
  }
  const look = patch === 'reset' ? undefined : patchLook(next.look, patch);
  if (look) next.look = look;
  else delete next.look;
  return next;
}

/**
 * Turns the matching set on (the bottom follows the top's look again) or off (the bottom starts from a copy of the
 * shared look and is edited on its own).
 */
export function withMatchingSet(underlayer: UnderlayerParams | undefined, on: boolean): UnderlayerParams {
  const next: UnderlayerParams = { ...underlayer };
  if (on) delete next.bottomLook;
  else if (next.bottomLook === undefined) next.bottomLook = next.look ? structuredClone(next.look) : {};
  return next;
}

/** Import ids of the images the underlayer looks use (kept with the project, SWIM1 pruning). */
export function underlayerImages(underlayer: UnderlayerParams | undefined): string[] {
  return [underlayer?.look?.image?.importId, underlayer?.bottomLook?.image?.importId].filter((id): id is string => !!id);
}
