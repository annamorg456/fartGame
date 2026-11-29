// The upper floor and the stairs (W1, docs/work/W1-upstairs.md), in house coordinates (SPEC §47.8: metres, north is
// -Z; yaw in degrees, 0 faces +Z). The upper floor is its own room asset (`room.house_upper`, built from
// asset-pipeline/config/rooms/house_upper.json in coordinates centred on its outline), placed at UPPER_OFFSET over the
// east part of the house: the landing over the entrance hall, the upstairs hall over the corridor, Chiara's room over
// the main bedroom, the upstairs bathroom over the bathroom, the guest room over the game room. The staircase stands in
// the entrance hall against its west wall, its foot by the front door, rising north to the landing. Nobody walks it:
// E near the foot fades him up, E at the top fades him down. Shared by the bake (tools/gamePack/houseScene.ts) and the
// lean runtime (engine/house.ts, engine/roam.ts). Pure data.
import type { RoomId } from '../core/contracts.ts';
import type { StairEnd } from '../core/stairs.ts';

/** A storey: 0 the ground floor, 1 the upper floor. */
export type Level = 0 | 1;

/** The upper floor's height: the ground floor's 2.7 m ceiling and a 0.25 m slab. */
export const UPPER_Y = 2.95;
/** Where the upper floor's own coordinates sit in the house. */
export const UPPER_OFFSET: readonly [number, number, number] = [4.3, UPPER_Y, 0];
/** Both storeys' ceiling height above their floor (m). */
export const CEILING = 2.7;
/** The floor height of each storey. */
export const LEVEL_Y: Readonly<Record<Level, number>> = { 0: 0, 1: UPPER_Y };

/** The upper floor's rooms (the cells of `room.house_upper`). */
export const UPPER_ROOMS: readonly RoomId[] = ['landing', 'upper_hall', 'chiara_room', 'upper_bathroom', 'guest_room'];
export const levelOfRoom = (room: RoomId): Level => (UPPER_ROOMS.includes(room) ? 1 : 0);

/** The stairwell [x0, z0, x1, z1]: the hole in the entrance hall's ceiling and in the landing's floor. */
export const STAIRWELL: readonly [number, number, number, number] = [4.8, 1.2, 5.74, 4.2];
/** The room seen through the stairwell from the other floor (it is drawn with that floor). */
export const SEEN_THROUGH: Readonly<Partial<Record<RoomId, RoomId>>> = { entrance: 'landing', landing: 'entrance' };
/**
 * The other storey's rooms the free-roam culling may draw through the stairwell. Up it, every upstairs room (the
 * landing, and the upstairs hall or the guest room through its archway and doors); down it, the entrance hall alone:
 * the staircase fills the hole below, and the slab hides the hall's archway to the corridor from every spot upstairs.
 */
export const THROUGH_STAIRWELL: Readonly<Record<Level, readonly RoomId[]>> = { 0: UPPER_ROOMS, 1: ['entrance'] };

/** The staircase (prop.staircase, 0.916 x 3.81 m): its footprint centre, its foot to the south (yaw 0). */
export const STAIRCASE = { assetId: 'prop.staircase', name: 'Staircase', at: [5.26, 0, 3.105], yaw: 0 } as const;

/**
 * The entrance hall's pieces the staircase displaces (in the lean runtime's baked house; the studio runtime's house
 * document keeps them): moved to a new spot, or taken out (null).
 */
export const ENTRANCE_MOVES: Readonly<Record<string, { at: [number, number, number]; yaw: number } | null>> = {
  'Console with mirror': { at: [7.64, 0, 4.0], yaw: -90 },
  'Shoe bench': null,
};

/**
 * The two ends of the stairs: E near the foot goes up, E at the top goes down. `target` is the point he must be near
 * and facing (the first steps, the top step); `at` and `yaw` where he arrives on the other floor.
 */
export const STAIRS: Readonly<{ bottom: StairEnd; top: StairEnd }> = {
  bottom: { level: 0, target: { x: 5.5, z: 4.8 }, reach: 1.0, label: 'Go upstairs', to: { level: 1, x: 5.4, z: 0.55, yaw: 180 } },
  top: { level: 1, target: { x: 5.26, z: 1.25 }, reach: 0.95, label: 'Go downstairs', to: { level: 0, x: 6.2, z: 4.45, yaw: 180 } },
};
