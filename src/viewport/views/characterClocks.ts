// ANIME1 (SPEC §46.1): the clock each character posed with in its last update (profile.characterClock). The render
// probe reads it: inside a render step every character must have posed on the 'scene' clock. React-free.
import type { CharacterClock } from '../../animation/mixer/time.ts';
import type { Id } from '../../document/types.ts';

const clocks = new Map<Id, CharacterClock>();

export const characterClocks = {
  /** Records a character's clock (null: the character is gone). */
  set(id: Id, clock: CharacterClock | null): void {
    if (clock) clocks.set(id, clock);
    else clocks.delete(id);
  },
  /** 'live' when any character posed on the live clock in its last update, else 'scene'. */
  applied(): CharacterClock {
    for (const clock of clocks.values()) if (clock === 'live') return 'live';
    return 'scene';
  },
};
