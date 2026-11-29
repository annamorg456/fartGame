// The other guys on the lean runtime (E2B): drawn from his own modular parts (game-pack chars: a face x body skin, a cut,
// the hair and underwear tinted), so no guy needs a bake of his own. The board game's set is baked with Luca rebuilt
// from this look (tools/gamePack/boardGameSet.ts), so his clips fit the parts he is drawn with. His face is another one
// when the player picked the same (engine/boardGame.ts). Short hair, light skin, brown eyes, 20 to 26 (CLAUDE.md).
import type { GuyId } from '../core/contracts.ts';
import type { HisLook } from '../core/types.ts';

export const GUY_LEAN_LOOK: Readonly<Record<GuyId, HisLook>> = {
  luca: { name: 'Luca', face: 2, hair: 'short', hairColor: '#6b3a22', body: 'fit', underwear: 'trunks', underwearColor: '#1f1f22' },
  marco: { name: 'Marco', face: 3, hair: 'side_part', hairColor: '#2b1d14', body: 'built', underwear: 'boxer_briefs', underwearColor: '#2f3e5c' },
};

/** His look with another face when the player's is the same (the skeleton and the seat are the face's own: any fits). */
export function guyLookBeside(id: GuyId, player: HisLook): HisLook {
  const look = GUY_LEAN_LOOK[id];
  return look.face === player.face ? { ...look, face: (look.face + 1) % 4 } : look;
}
