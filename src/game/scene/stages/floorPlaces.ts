// The floor face-sit's places (docs/work/W6-session-place-and-bare.md §1): the session happens where they are. The
// living room rug (S1's session; after a Sniff at the couch) and the kitchen floor (after a Sniff at the stove or the
// fridge). Each place: his face on the floor, which way his feet point, the side the cameras stand on, the pieces
// cleared away, where a girl waits her turn, where he and she go after. The cameras are offsets from his face
// [along his body toward his feet, up, toward the cameras' side], so a place turns the rug's whole set; a lens that
// would stand in the room's furniture or a wall gets its own offsets. Pure data and maths.
import type { Vec3 } from '../../../document/types.ts';

export type FloorPlaceId = 'rug' | 'kitchen';

/** The floor stage's lenses (a ShotSet's roles). */
export type FloorLensRole = 'wide' | 'twoShot' | 'profileL' | 'profileTight' | 'face' | 'front' | 'herFace' | 'feet' | 'overShoulder';

export interface FloorLens {
  name: string;
  /** [along his body toward his feet, up (world y), toward the cameras' side] from his face (m). */
  eye: Vec3;
  target: Vec3;
  mm: number;
}

/**
 * The rug's station (S1, F39's values): every lens on the south side of his body (the couch is north) or behind her.
 * Head and shoulders only where she faces the lens (her face: Bare is below).
 */
export const FLOOR_LENSES: Readonly<Record<FloorLensRole, FloorLens>> = {
  wide: { name: 'The two of them · wide', eye: [0.95, 2.0, 2.15], target: [0.45, 0.42, 0], mm: 20 },
  twoShot: { name: 'Side on', eye: [0.35, 1.05, 2.0], target: [0.3, 0.45, 0], mm: 24 },
  profileL: { name: 'His side profile', eye: [0.06, 0.36, 1.3], target: [-0.03, 0.24, 0], mm: 40 },
  profileTight: { name: 'His side profile, tight', eye: [0.05, 0.33, 0.95], target: [-0.03, 0.24, 0], mm: 50 },
  face: { name: 'His face, from behind her', eye: [0.5, 0.62, 0.62], target: [0, 0.3, 0], mm: 28 },
  front: { name: 'Her, from the side', eye: [0.1, 1.0, 1.35], target: [-0.15, 0.62, 0], mm: 28 },
  herFace: { name: 'Her face', eye: [-0.95, 0.98, 0.45], target: [-0.08, 0.95, 0], mm: 45 },
  feet: { name: 'His legs', eye: [1.85, 0.6, 1.15], target: [0.85, 0.2, 0], mm: 40 },
  overShoulder: { name: 'Over her shoulder', eye: [0.5, 1.28, 0.28], target: [-0.08, 0.3, 0], mm: 26 },
};

export interface FloorPlace {
  id: FloorPlaceId;
  /** The room (house cell) the session is in. */
  cell: 'living' | 'kitchen';
  /** His face on the floor (y: the face's height lying down). */
  face: Vec3;
  /** Along his body toward his feet (unit, on the floor). */
  feet: Vec3;
  /** The cameras' side of his body (unit, on the floor; feet x side points down, as on the rug: the same side of her). */
  side: Vec3;
  /** Her yaw (degrees) when she stands before she sits on his face: facing his crown (-feet). */
  herYaw: number;
  /** Pieces of this room taken away for the session. */
  clear: readonly string[];
  /** Where a girl waits her turn: [along, side] from his face, the next one a step along his body; her yaw. */
  wait: { at: [number, number]; step: number; yaw: number };
  /** Lenses that do not fit at the rug's offsets (they would stand in the furniture or a wall). */
  lenses: Partial<Record<FloorLensRole, Partial<FloorLens>>>;
  /** Where he stands in free roam after the session, facing (degrees), and her activity then. */
  after: { x: number; z: number; yaw: number };
  afterActivity: 'tv' | 'cook';
}

export const FLOOR_PLACES: Readonly<Record<FloorPlaceId, FloorPlace>> = {
  // The rug (the coffee table and its books pushed aside), his feet toward the east, the cameras south.
  rug: {
    id: 'rug', cell: 'living', face: [-5.9, 0.26, 2.75], feet: [1, 0, 0], side: [0, 0, 1], herYaw: -90,
    clear: ['Coffee table', 'Books'], wait: { at: [-0.35, -0.75], step: 0.75, yaw: 180 }, lenses: {},
    after: { x: -4.3, z: 2.55, yaw: 180 }, afterActivity: 'tv',
  },
  // The kitchen's south-west corner (game-runner/notes/W6.md D1): he lies along the west wall's strip (0.85 m from the
  // wall and from the island's west end), his face to the south (the archway), his feet toward the stove; the cameras
  // east of him, where the floor is open south of the stools. His legs are seen from beyond his feet (the rug's offsets
  // would stand in the island), her face from the archway's west end (they would stand in the wall), head and
  // shoulders. A waiting girl stands by the west wall, facing him.
  kitchen: {
    id: 'kitchen', cell: 'kitchen', face: [-6.95, 0.26, -1.55], feet: [0, 0, -1], side: [1, 0, 0], herYaw: 0,
    clear: [], wait: { at: [-0.2, -0.55], step: 0.75, yaw: 90 },
    lenses: {
      feet: { eye: [2.3, 0.6, 0.4], target: [0.85, 0.2, 0] },
      herFace: { eye: [-0.65, 1.0, 1.1], target: [-0.08, 0.95, 0] },
    },
    after: { x: -6.3, z: -1.3, yaw: 180 }, afterActivity: 'cook',
  },
};

/** The place by id (an unknown or missing one: the rug). */
export function floorPlace(id: string | undefined): FloorPlace {
  return id && id in FLOOR_PLACES ? FLOOR_PLACES[id as FloorPlaceId] : FLOOR_PLACES.rug;
}

/** The floor place of a session's room (the kitchen floor in the kitchen, else the rug). */
export const floorPlaceOfRoom = (room: string | undefined): FloorPlaceId => (room === 'kitchen' ? 'kitchen' : 'rug');

/** A point [along, up, side] of a place in the world (the rug's numbers come out as they always were). */
export function placeAt(p: FloorPlace, [along, up, side]: Vec3): Vec3 {
  return [p.face[0] + along * p.feet[0] + side * p.side[0], up, p.face[2] + along * p.feet[2] + side * p.side[2]];
}

/** A place's lenses in the world: eye, target and lens (mm) per role. */
export function placeLenses(p: FloorPlace): Record<FloorLensRole, { name: string; eye: Vec3; target: Vec3; mm: number }> {
  const out = {} as Record<FloorLensRole, { name: string; eye: Vec3; target: Vec3; mm: number }>;
  for (const [role, base] of Object.entries(FLOOR_LENSES) as Array<[FloorLensRole, FloorLens]>) {
    const l = { ...base, ...p.lenses[role] };
    out[role] = { name: l.name, eye: placeAt(p, l.eye), target: placeAt(p, l.target), mm: l.mm };
  }
  return out;
}
