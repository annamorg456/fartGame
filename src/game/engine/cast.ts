// The cast's baked parts (pack.json `chars`): Sophie by dress level, him from the creator's choices (face, body, cut,
// hair colour; his outfit by dress level and stage: Dressed, or his underwear style tinted his colour). E1 bakes Sophie
// Dressed and Underwear; Bare falls back to Underwear (E2 bakes Bare with its camera guard). Pure lookups.
import type { GamePack, GirlPack, HimPack } from './assets.ts';
import type { CharacterParts } from './character.ts';
import type { GirlId } from '../core/contracts.ts';
import type { DressLevel, HisLook } from '../core/types.ts';
import { GIRL_LOOKS } from '../data/girlLooks.ts';
import { effectiveDress, type Stage } from '../core/dress.ts';

export function sophieParts(pack: GamePack, dress: DressLevel, stage: Stage = 'roam'): CharacterParts {
  const s = pack.chars?.sophie as GirlPack | undefined;
  if (!s) throw new Error('Sophie is not baked (npm run pipeline -- game-pack chars)');
  const worn = effectiveDress(dress, stage);
  // A level without its parts: Bare falls back to Underwear (never less covered), then Dressed.
  const clothes = s.clothes[worn] ?? (worn === 'bare' ? s.clothes.underwear : undefined) ?? s.clothes.dressed!;
  return { skin: s.skin, eyes: s.eyes, cards: s.cards, clothes: clothes.glb, hiddenCells: clothes.hiddenCells, scale: s.scale, lift: s.lift, hairTint: GIRL_LOOKS.sophie.hairColor, layered: true };
}

/**
 * Any girl's parts (E2A: the household) for a dress level on a stage. The sister is always dressed (data/girlLooks.ts
 * alwaysDressed; never Bare, never in a session). A level without its parts falls back toward more covered.
 */
export function girlParts(pack: GamePack, id: GirlId, dress: DressLevel, stage: Stage = 'roam'): CharacterParts {
  const s = pack.chars?.[id] as GirlPack | undefined;
  if (!s) throw new Error(`${id} is not baked (npm run pipeline -- game-pack chars --only ${id})`);
  const worn = GIRL_LOOKS[id].alwaysDressed ? 'dressed' : effectiveDress(dress, stage);
  const clothes = s.clothes[worn] ?? (worn === 'bare' ? s.clothes.underwear : undefined) ?? s.clothes.dressed!;
  return { skin: s.skin, eyes: s.eyes, cards: s.cards, clothes: clothes.glb, hiddenCells: clothes.hiddenCells, scale: s.scale, lift: s.lift, hairTint: GIRL_LOOKS[id].hairColor, layered: true };
}

/** Whether a girl is baked (her character parts in the pack). */
export const girlBaked = (pack: GamePack, id: GirlId): boolean => !!pack.chars?.[id];

/** A girl's roam clip set: Sophie's own (E1's names), the others' (E2A: animRoam.ts's `act:`, `sit:`, `rise:` clips). */
export const roamSetOf = (id: GirlId): string => `roam-${id}`;

const FACES = 4;
/** Light skin: his reads tanned at the women's saturation. */
const HIS_SKIN_SATURATION = 1.12;

export function himParts(pack: GamePack, look: HisLook, dress: DressLevel, stage: Stage = 'roam'): CharacterParts {
  const h = pack.chars?.him as HimPack | undefined;
  if (!h) throw new Error('He is not baked (npm run pipeline -- game-pack chars)');
  const face = Math.max(0, Math.min(FACES - 1, Math.round(look.face)));
  const key = `f${face}_${look.body}`;
  const v = h.variants[key] ?? h.variants.f0_normal!;
  const cards = h.cards[`${key}_${look.hair}`] ?? h.cards[`f0_normal_${look.hair}`] ?? Object.values(h.cards)[0]!;
  const worn = effectiveDress(dress, stage);
  const outfit = worn === 'dressed' ? 'dressed' : look.underwear;
  const clothes = h.clothes[`${look.body}_${outfit}`] ?? h.clothes[`normal_${outfit}`] ?? h.clothes.normal_dressed!;
  return {
    skin: v.skin, eyes: v.eyes, cards, clothes: clothes.glb, hiddenCells: clothes.hiddenCells, scale: v.scale, lift: v.lift,
    hairTint: look.hairColor, skinSat: HIS_SKIN_SATURATION, clothesTint: clothes.tinted ? look.underwearColor : undefined,
  };
}

/** His clip sets follow his body (the joint offsets differ). */
export const himSets = (look: HisLook): { roam: string; cut: string; session: string } => ({
  roam: `roam-him-${look.body}`, cut: `cut-${look.body}`, session: `session-${look.body}`,
});

/**
 * The floor face-sit's set where it happens (W6: game-pack anims bakes one entry per place): the living room rug's
 * `session-<body>` (as E1 shipped it), the kitchen floor's `session-kitchen-<body>`.
 */
export const sessionSet = (look: HisLook, place: string): string => (place === 'kitchen' ? `session-kitchen-${look.body}` : `session-${look.body}`);

/** Whether her Bare outfit is baked (going bare in a session needs it: W6, docs/GAME_FEEDBACK.md 7); E2A: any girl's. */
export const bareBaked = (pack: GamePack, id: GirlId = 'sophie'): boolean => !!(pack.chars?.[id] as GirlPack | undefined)?.clothes.bare;
