// The girls' looks (docs/GAME_PLAN.md §2, §9; CLAUDE.md fixed rules): each from a films' cast preset, 20 to 26, light
// skin, brown eyes, long women-fitted hair (loose, a braid or a ponytail; never a bun or a short cut), and what she
// wears at each dress level. Dressed: everyday clothes; Underwear: her underlayer; Bare (sessions only, under the film
// cameras): the underlayer top with a bare bottom, as in the films. The sister is always dressed: she is never in a
// session or a fart scene. Pure data, read by scene/cast.ts.
import type { GirlId } from '../core/contracts.ts';
import type { UnderBottomId, UnderTopId } from '../../character/outfit/underlayerStyles.ts';

export interface GirlLook {
  name: string;
  preset: string;
  /** One of the films' long styles (tools/filmLook.ts LONG_HAIR: hair.long, hair.braid, hair.ponytail). */
  hair: 'hair.long' | 'hair.braid' | 'hair.ponytail';
  hairColor: string;
  /** A light skin (a preset's tan skin is replaced). */
  skin: string;
  /** Dressed: garments and their colours. */
  dressed: ReadonlyArray<{ assetId: string; color: string }>;
  under: { top: UnderTopId; bottom: UnderBottomId; color: string };
  /** The sister: Dressed at every level (never in a session). */
  alwaysDressed?: boolean;
  /** Her placement offset in the kit (body proportions variety). */
  offset: number;
}

export const GIRL_LOOKS: Readonly<Record<GirlId, GirlLook>> = {
  sophie: {
    name: 'Sophie', preset: 'preset.sophie', hair: 'hair.long', hairColor: '#d8b57d', skin: '#f3dccd',
    // A rose tank (a white one rimmed with the fabric's grazing sheen read as a glowing outline) and denim shorts.
    dressed: [{ assetId: 'garment.tank', color: '#d4687f' }, { assetId: 'garment.shorts', color: '#5f7fa6' }],
    under: { top: 'bralette', bottom: 'cheeky', color: '#e9a3b3' }, offset: 0.7,
  },
  chiara: {
    // Loose long hair: she is seen from the front the most (the talk scenes), where the braid read as a short cut.
    name: 'Chiara', preset: 'preset.ava', hair: 'hair.long', hairColor: '#5a3a22', skin: '#efd2bd',
    dressed: [{ assetId: 'garment.tshirt', color: '#7d9a7e' }, { assetId: 'garment.sweatpants', color: '#8a8f99' }],
    under: { top: 'sports', bottom: 'classic', color: '#9fb4c7' }, alwaysDressed: true, offset: 0.5,
  },
  kiki: {
    name: 'Kiki', preset: 'preset.kiki', hair: 'hair.braid', hairColor: '#e9e1cd', skin: '#eccdb6',
    dressed: [{ assetId: 'garment.crop_top', color: '#e8c547' }, { assetId: 'garment.shorts', color: '#2f2f35' }],
    under: { top: 'triangle', bottom: 'cheeky', color: '#f2c94c' }, offset: 0.9,
  },
  elena: {
    name: 'Elena', preset: 'preset.elena', hair: 'hair.long', hairColor: '#7e3b22', skin: '#eccdb6',
    dressed: [{ assetId: 'garment.tank', color: '#2f8f8a' }, { assetId: 'garment.shorts', color: '#3a3a44' }],
    under: { top: 'sports', bottom: 'cheeky', color: '#2f8f8a' }, offset: 0.6,
  },
  maya: {
    name: 'Maya', preset: 'preset.maya', hair: 'hair.ponytail', hairColor: '#171414', skin: '#eccdb6',
    dressed: [{ assetId: 'garment.tshirt', color: '#9d8fcf' }, { assetId: 'garment.sweatpants', color: '#3b4a6b' }],
    under: { top: 'bralette', bottom: 'cheeky', color: '#b9a8e6' }, offset: 1.1,
  },
};
