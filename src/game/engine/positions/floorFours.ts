// Her on all fours, him half sitting behind her against the couch (the living room) or the wall (the kitchen): the film's
// hide and seek pose (scene/stages/floorFours.ts, baked as session-fours-<body> and session-fours-kitchen-<body>). The floor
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
  id: 'all_fours',
  set: (look, req) => foursSet(look, floorPlaceOfRoom(req?.room)),
  after: { at: { x: -4.3, z: 2.55, yaw: 180 }, activity: 'tv' },
};
