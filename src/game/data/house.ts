// Places in the house the game uses (house coordinates, SPEC §47.8: x −7.8…7.8, z −5.3…5.3, north is −Z; yaw in
// degrees, 0 faces +Z). The living room is x −7.8…−1.6, z −0.7…5.3 (the couch at z 1.6 facing the TV on the south
// wall); the kitchen x −7.8…−0.3, z −5.3…−0.82 (fridge, stove and counter along the north wall).
import type { Vec3 } from '../../document/types.ts';

export interface Spot {
  at: Vec3;
  yaw: number;
}

/**
 * Free roam's timeline (s), looping: short, because the studio's per-character derivations (the life plan's head
 * spans, transitions, smell layers) sample the whole timeline on every document change; free roam only writes
 * short-lived items into it (her farts, faces, voices) and clears them before each wrap (world/day.ts).
 */
export const ROAM_DURATION = 300;

/** Where he starts the day: the living room east of the couch, looking toward the kitchen archway. */
export const HIM_START: Spot = { at: [-3.3, 0, 1.7], yaw: -150 };
/** Where Sophie starts: at the stove. */
export const SOPHIE_START: Spot = { at: [-6.74, 0, -4.3], yaw: 180 };

/** The front door (the entrance hall's south wall, x 6.3): a girl comes in here facing north and leaves through it. */
export const FRONT_DOOR: { inside: Spot; outside: Spot } = {
  inside: { at: [6.3, 0, 4.75], yaw: 180 },
  outside: { at: [6.3, 0, 6.0], yaw: 180 },
};

/** Where the bed is used to sleep (E): his side, the north half (the bed's 'left'). */
export const BED_SPOT: Spot = { at: [-0.25, 0, 1.75], yaw: 0 };
