// Places in the house the game uses (house coordinates, SPEC §47.8: x −7.8…7.8, z −5.3…5.3, north is −Z; yaw in
// degrees, 0 faces +Z). The living room is x −7.8…−1.6, z −0.7…5.3 (the couch at z 1.6 facing the TV on the south
// wall); the kitchen x −7.8…−0.3, z −5.3…−0.82 (fridge, stove and counter along the north wall).
import type { Vec3 } from '../../document/types.ts';

export interface Spot {
  at: Vec3;
  yaw: number;
}

/** Where he starts the day: the living room east of the couch, looking toward the kitchen archway. */
export const HIM_START: Spot = { at: [-3.3, 0, 1.7], yaw: -150 };
/** Where Sophie starts: at the stove. */
export const SOPHIE_START: Spot = { at: [-6.74, 0, -4.3], yaw: 180 };
