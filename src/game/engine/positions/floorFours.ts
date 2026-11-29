// Her on all fours over his face on the floor (W5): where the floor face-sit happens (the living room rug, the kitchen
// floor: scene/stages/floorFours.ts, baked as session-fours-<body> and session-fours-kitchen-<body>). The floor
// session switches to it on her "Want me on all fours?" (engine/foursQuestion.ts); a request for all fours in those
// rooms starts with it. Pure.
import { floorPlaceOfRoom } from '../../scene/stages/floorPlaces.ts';
import type { HisLook } from '../../core/types.ts';
import type { LeanPosition } from './types.ts';

/** The rooms where all fours is on the floor (the floor face-sit's places). */
export const FOURS_ROOMS: readonly string[] = ['living', 'kitchen'];

/** The all-fours set of a floor place for his body. */
export const foursSet = (look: HisLook, place: string): string => (place === 'kitchen' ? `session-fours-kitchen-${look.body}` : `session-fours-${look.body}`);

export const floorFoursPosition: LeanPosition = {
  id: 'floor_fours',
  position: 'all_fours',
  plays: (req) => req.position === 'all_fours' && FOURS_ROOMS.includes(req.room ?? ''),
  set: (look, req) => foursSet(look, floorPlaceOfRoom(req.room)),
};
