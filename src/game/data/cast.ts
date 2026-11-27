// The game's cast ids and look choices (docs/GAME_PLAN.md §3, §9). Fixed entity ids, so every scene document the game
// builds (the house, a cut scene, a session) keeps the same characters and the viewport never rebuilds them.
import type { BodyType } from '../core/types.ts';
import type { GirlId, GuyId } from '../core/contracts.ts';

export const HIM_ID = 'gamehim00001';
export const SOPHIE_ID = 'gamesoph0001';

/** Every girl's entity id (12 characters, like the kit's ids). */
export const GIRL_ENTITY: Readonly<Record<GirlId, string>> = {
  sophie: SOPHIE_ID,
  chiara: 'gamechia0001',
  kiki: 'gamekiki0001',
  elena: 'gameelen0001',
  maya: 'gamemaya0001',
};

/** The other guys' entity ids (chapters 3 to 5). */
export const GUY_ENTITY: Readonly<Record<GuyId, string>> = {
  luca: 'gameluca0001',
  marco: 'gamemarc0001',
};

/** The girl an entity id belongs to (null: him, a guy or a prop). */
export function girlOfEntity(id: string): GirlId | null {
  for (const [girl, e] of Object.entries(GIRL_ENTITY) as Array<[GirlId, string]>) if (e === id) return girl;
  return null;
}

/** The four library men: their faces are the creator's faces, their bodies its body types. */
export const FACE_PRESETS = ['preset.leo', 'preset.max', 'preset.jake', 'preset.luca'] as const;
export const BODY_PRESETS: Readonly<Record<BodyType, string>> = { normal: 'preset.leo', skinny: 'preset.max', built: 'preset.jake', fit: 'preset.luca' };
/** One light skin for him (the presets range from light to tan). */
export const HIS_SKIN = '#eac6aa';
