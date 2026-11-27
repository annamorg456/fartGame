// The other guys (docs/GAME_PLAN.md §9 chapters 3 to 5; GAME_LANES LA 7): Luca (a fellow victim, then a rival) and
// Marco (the judge, then a rival). They never fart: they take farts or judge them. 20 to 26, short hair, light skin.
// Their 3D looks are LB's; the colours are for the screens.
import type { ChapterId, GuyId } from '../core/contracts.ts';
import type { ToleranceId } from '../core/types.ts';

export type GuyRole = 'victim' | 'rival' | 'judge';

export interface GuyProfile {
  id: GuyId;
  name: string;
  age: number;
  role: string;
  roles: readonly GuyRole[];
  /** How much he takes (the tolerance duel). */
  tolerance: ToleranceId;
  /** As a judge: how harsh (0 lenient – 1 harsh) and how much he cares about the sound vs the smell (0 smell – 1 sound). */
  judge: { harsh: number; sound: number };
  chapter: Exclude<ChapterId, 'free'>;
  color: string;
  hair: string;
}

export const GUYS: Readonly<Record<GuyId, GuyProfile>> = {
  luca: {
    id: 'luca', name: 'Luca', age: 23, role: 'Kiki\'s friend. Came for board game night, stayed as a second victim. Thinks he can take more than you.',
    roles: ['victim', 'rival'], tolerance: 'tough', judge: { harsh: 0.3, sound: 0.6 }, chapter: 3, color: '#6fb38a', hair: '#2a1d14',
  },
  marco: {
    id: 'marco', name: 'Marco', age: 26, role: 'Elena\'s cousin. Very serious about judging. Owns a clipboard.',
    roles: ['judge', 'rival'], tolerance: 'average', judge: { harsh: 0.7, sound: 0.35 }, chapter: 4, color: '#c9a35b', hair: '#3b2a1e',
  },
};

export const guyName = (id: GuyId): string => GUYS[id].name;
