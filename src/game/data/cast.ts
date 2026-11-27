// The game's cast ids and look choices (docs/GAME_PLAN.md §3, §9). Fixed entity ids, so every scene document the game
// builds (the house, a cut scene, a session) keeps the same characters and the viewport never rebuilds them.
import type { BodyType } from '../core/types.ts';

export const HIM_ID = 'gamehim00001';
export const SOPHIE_ID = 'gamesoph0001';

/** The four library men: their faces are the creator's faces, their bodies its body types. */
export const FACE_PRESETS = ['preset.leo', 'preset.max', 'preset.jake', 'preset.luca'] as const;
export const BODY_PRESETS: Readonly<Record<BodyType, string>> = { normal: 'preset.leo', skinny: 'preset.max', built: 'preset.jake', fit: 'preset.luca' };
/** One light skin for him (the presets range from light to tan). */
export const HIS_SKIN = '#eac6aa';
