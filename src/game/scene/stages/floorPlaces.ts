// The floor face-sit's places (docs/work/W6-session-place-and-bare.md §1): the session happens where they are. The
// living room rug (S1's session; after a Sniff at the couch) and the kitchen floor (after a Sniff at the stove or the
// fridge). Each place: his face on the floor, which way his feet point, the side the cameras stand on, the pieces
// cleared away, where a girl waits her turn, where he and she go after. The cameras are offsets from his face
// [along his body toward his feet, up, toward the cameras' side], so a place turns the whole set; a lens that would
// stand in the room's furniture or a wall gets its own offsets. Pure data and maths.
// W6 §4: she sits facing his feet as the films do ("Three on his face"), so every lens is beside her, behind her
// (toward his crown) or above; in front of her only her head and shoulders, or his legs with her out of the frame.
import type { Vec3 } from '../../../document/types.ts';

export type FloorPlaceId = 'rug' | 'kitchen';

/** The floor stage's lenses (a ShotSet's roles). */
export type FloorLensRole = 'wide' | 'twoShot' | 'profileL' | 'profileTight' | 'face' | 'front' | 'herFace' | 'feet' | 'overShoulder';
/** The lie-down cut scene's lenses (scene/lieDownScene.ts). */
export type IntroLensRole = 'herFace' | 'wide' | 'step' | 'sitting';

export interface FloorLens {
  name: string;
  /** [along his body toward his feet, up (world y), toward the cameras' side] from his face (m). */
  eye: Vec3;
  target: Vec3;
  mm: number;
}

/**
 * The station for her facing his feet: the side ones on the cameras' side of his body, his face from behind her (toward
 * his crown), her face head and shoulders from in front of her, his legs from the side with her out of the frame.
 */
export const FLOOR_LENSES: Readonly<Record<FloorLensRole, FloorLens>> = {
  wide: { name: 'The two of them · wide', eye: [0.55, 1.9, 2.15], target: [0.45, 0.42, 0], mm: 20 },
  twoShot: { name: 'Side on', eye: [0.2, 1.05, 2.0], target: [0.25, 0.45, 0], mm: 24 },
  profileL: { name: 'His side profile', eye: [0.06, 0.36, 1.3], target: [-0.03, 0.24, 0], mm: 40 },
  profileTight: { name: 'His side profile, tight', eye: [0.05, 0.33, 0.95], target: [-0.03, 0.24, 0], mm: 50 },
  face: { name: 'His face, from behind her', eye: [-0.55, 0.62, 0.62], target: [0.02, 0.3, 0], mm: 28 },
  front: { name: 'Her, from the side', eye: [0.0, 1.0, 1.35], target: [0.05, 0.62, 0], mm: 28 },
  // Head and shoulders only (she faces this way; Bare is below), as the films' ("Three on his face": from low in front
  // of her right shoulder, up at her face as she looks down at his chest): her collarbones at the frame's foot, her
  // hips far below it. (Level with her face from a metre, the lens saw the top of her bent head.)
  herFace: { name: 'Her face', eye: [0.85, 0.58, 0.38], target: [0.3, 0.9, 0.02], mm: 45 },
  feet: { name: 'His legs', eye: [1.7, 0.5, 1.15], target: [1.2, 0.15, 0], mm: 45 },
  overShoulder: { name: 'Over her shoulder', eye: [-0.5, 1.28, 0.28], target: [0.15, 0.3, 0], mm: 26 },
};

export interface FloorPlace {
  id: FloorPlaceId;
  /** The room (house cell) the session is in. */
  cell: 'living' | 'kitchen';
  /** His face on the floor (y: the face's height lying down). */
  face: Vec3;
  /** Along his body toward his feet (unit, on the floor). She faces this way on his face. */
  feet: Vec3;
  /** The cameras' side of his body (unit, on the floor; feet x side points down, as on the rug: the same side of her). */
  side: Vec3;
  /** Pieces of this room taken away for the session. */
  clear: readonly string[];
  /** Where a girl waits her turn: [along, side] from his face, the next one a step along his body; her yaw. */
  wait: { at: [number, number]; step: number; yaw: number };
  /** Lenses that do not fit at the shared offsets (they would stand in the furniture or a wall, or see it close up). */
  lenses: Partial<Record<FloorLensRole, Partial<FloorLens>>>;
  /** The same for the lie-down cut scene's lenses (scene/lieDownScene.ts). */
  introLenses: Partial<Record<IntroLensRole, Partial<FloorLens>>>;
  /** Where he stands in free roam after the session, facing (degrees), and her activity then. */
  after: { x: number; z: number; yaw: number };
  afterActivity: 'tv' | 'cook';
}

export const FLOOR_PLACES: Readonly<Record<FloorPlaceId, FloorPlace>> = {
  // The rug (the coffee table and its books pushed aside), his feet toward the east, the cameras south. A waiting girl
  // kneels beside his head on the couch side, her back to the cameras.
  rug: {
    id: 'rug', cell: 'living', face: [-5.9, 0.26, 2.75], feet: [1, 0, 0], side: [0, 0, 1],
    clear: ['Coffee table', 'Books'], wait: { at: [-0.35, -0.75], step: 0.75, yaw: 180 }, lenses: {}, introLenses: {},
    after: { x: -4.3, z: 2.55, yaw: 180 }, afterActivity: 'tv',
  },
  // The kitchen's south-west corner (game-runner/notes/W6.md D1, D3, D11): he lies along the west wall's strip (0.85 m
  // from the wall and from the island's west end), his face to the south (1.3 m from the south wall: she stands beyond
  // his crown before she steps up to it), his feet toward the stove (0.75 m short of it); the cameras east of him, where
  // the floor is open south of the stools. His legs from the west side (the shared offsets would stand in the island).
  // The wide shots and the side-on stand south-east of him (D8: at the shared offsets a bar stool stood right under the
  // wide and between the side-on and his legs; the stools stay, baked into the room). A waiting girl stands by the west
  // wall beside his legs, her back to the cameras.
  kitchen: {
    id: 'kitchen', cell: 'kitchen', face: [-6.95, 0.26, -2.1], feet: [0, 0, -1], side: [1, 0, 0],
    clear: [], wait: { at: [1.0, -0.6], step: 0.6, yaw: -90 },
    lenses: {
      wide: { eye: [-0.95, 2.05, 1.25], target: [0.55, 0.35, 0] },
      twoShot: { eye: [-0.8, 1.05, 1.4], target: [0.3, 0.45, 0] },
      feet: { eye: [1.3, 0.5, -0.65], target: [1.2, 0.15, 0] },
    },
    introLenses: {
      wide: { eye: [-0.95, 1.75, 1.55], target: [0.0, 0.7, 0] },
      sitting: { eye: [-0.15, 0.6, 1.35] },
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

/** A point [along, up, side] of a place in the world. */
export function placeAt(p: FloorPlace, [along, up, side]: Vec3): Vec3 {
  const r = (v: number): number => Math.round(v * 10000) / 10000;
  return [r(p.face[0] + along * p.feet[0] + side * p.side[0]), up, r(p.face[2] + along * p.feet[2] + side * p.side[2])];
}

/** The yaw (degrees, 0 = +Z) she faces on his face: toward his feet. */
export const herYawOf = (p: FloorPlace): number => Math.round((Math.atan2(p.feet[0], p.feet[2]) * 180) / Math.PI);

/** A place's lenses in the world: eye, target and lens (mm) per role. */
export function placeLenses(p: FloorPlace): Record<FloorLensRole, { name: string; eye: Vec3; target: Vec3; mm: number }> {
  const out = {} as Record<FloorLensRole, { name: string; eye: Vec3; target: Vec3; mm: number }>;
  for (const [role, base] of Object.entries(FLOOR_LENSES) as Array<[FloorLensRole, FloorLens]>) {
    const l = { ...base, ...p.lenses[role] };
    out[role] = { name: l.name, eye: placeAt(p, l.eye), target: placeAt(p, l.target), mm: l.mm };
  }
  return out;
}
