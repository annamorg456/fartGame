// All the girls on him at the same time in a running session (the user, 2026-11-30: "when i select with more friends 'both
// at the same time' it's still one after the other"): "Both at once" ("All at once") puts every girl of the session on him
// under a dip to black, on the baked set of scene/stages/together.ts (two butt to butt on his face, a third bent over
// beside it), and every press is everyone's (engine/session.ts). On the living room floor, or on the bed when the session
// is in the bedroom. Pure lookups here; sessionChange.ts does the change. No React.
import type { FartGirlId, PositionId, RoomId, SessionRequest } from '../core/contracts.ts';
import type { HisLook } from '../core/types.ts';

export type TogetherPlace = 'rug' | 'bed';

/** At most this many on him at once. */
export const TOGETHER_MAX = 3;

/** The baked set for his body (game-pack anims `--only together`). */
export const togetherSet = (look: HisLook, place: TogetherPlace): string => (place === 'bed' ? `session-together-bed-${look.body}` : `session-together-${look.body}`);

/** The position it counts as there. */
export const togetherPosition = (place: TogetherPlace): PositionId => (place === 'bed' ? 'bed_facesit' : 'floor_facesit');

const IN_THE_BEDROOM: readonly PositionId[] = ['bed_facesit', 'real_sit', 'dutch_oven', 'dutch_flat', 'bed_pillow', 'gas_mask', 'fart_box'];

/** Where they all get on him: the bed for a session in the bedroom, else the living room floor. */
export function togetherPlaceOf(position: PositionId, room?: RoomId | SessionRequest['room']): TogetherPlace {
  if (IN_THE_BEDROOM.includes(position)) return 'bed';
  return room === 'bedroom' ? 'bed' : 'rug';
}

/** Whether it has to move for it (from a position that is not its own place's). */
export const togetherMoves = (position: PositionId): boolean => position !== 'floor_facesit' && position !== 'bed_facesit';

/** Who is on him: the girl on him now first, then the others in order, at most TOGETHER_MAX. */
export const togetherGirls = (now: FartGirlId, all: readonly FartGirlId[]): FartGirlId[] => [now, ...all.filter((g) => g !== now)].slice(0, TOGETHER_MAX);

/** Their keys in the set's parts (the scene player's). */
export const RIDER_KEYS = ['her', 'girl2', 'girl3'] as const;

/** Each girl's share of the stink when they fart together: the first's whole, the others' a little less. */
export const togetherShare = (index: number): number => (index === 0 ? 1 : 0.75);
