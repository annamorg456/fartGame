// His look as document fields (docs/GAME_PLAN.md §3): a library man's face, the picked body type, light skin, brown
// eyes, a short cut in the picked colour, his underwear, and the outfit of the dress level on the stage. Shared by the
// kit's builders (scene/cast.ts) and the creator's live preview.
import { BROWN_EYES } from '../../character/head/params.ts';
import type { CharacterPreset } from '../../character/presets/preset.ts';
import type { CharacterEntity } from '../../document/types.ts';
import { effectiveDress, type Stage } from '../core/dress.ts';
import type { DressLevel, HisLook } from '../core/types.ts';
import { BODY_PRESETS, FACE_PRESETS, HIS_SKIN } from './cast.ts';

export type HisFields = Pick<CharacterEntity, 'body' | 'head' | 'hair' | 'underlayer' | 'outfit'>;

export const HAIR_COLORS = ['#1e1612', '#3b2a1e', '#6b4a2f', '#a07a4f', '#c9a46a'] as const;
export const UNDERWEAR_COLORS = ['#2f3e5c', '#1f1f22', '#f0f0ee', '#8a2c2c', '#2f6b4f', '#6b4f8a'] as const;

/** A preset by id (the creator: the bundled library presets; the kit: its own preset list). */
export type PresetOf = (id: string) => CharacterPreset | undefined;

export function hisFields(look: HisLook, dress: DressLevel, stage: Stage, presetOf: PresetOf): HisFields {
  const preset = (id: string): CharacterPreset => {
    const p = presetOf(id);
    if (!p) throw new Error(`missing library preset ${id}`);
    return p;
  };
  const face = preset(FACE_PRESETS[Math.max(0, Math.min(FACE_PRESETS.length - 1, Math.round(look.face)))]!);
  const body = preset(BODY_PRESETS[look.body]).body;
  return {
    body: { ...body, age: Math.min(body.age, 0.15) },
    head: { ...structuredClone(face.head), skin: HIS_SKIN, eyes: BROWN_EYES },
    hair: { ...face.hair, styleId: look.hair === 'side_part' ? 'hair.side_part' : 'hair.short', color: look.hairColor, rootDarkening: 0.15 },
    underlayer: { bottom: look.underwear, look: { color: look.underwearColor } },
    outfit: effectiveDress(dress, stage) === 'dressed'
      ? { items: [{ assetId: 'garment.tshirt', look: { color: '#5b6b7d' } }, { assetId: 'garment.jeans' }] }
      : { items: [] },
  };
}
