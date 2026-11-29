// A session's stage (docs/GAME_PLAN.md §5, §7.1, §10): one position set up in a session document by the film kit, the
// way the films set it up (tools/longFilms): where he is (on the floor, on the bed, in a box, behind her stool), where
// each girl is (on his face, on the lid, on the stool, waiting beside), the position's 16:9 film camera set (never a
// bare woman from the front below the shoulders: session/bareSafe.ts), his POV (off with Bare), and what the live beats
// need (his posture for the reactions, the girl on him, her seat height, the box the farts go into, the settle).
import type { SceneEvent } from '../../../animation/timeline/model.ts';
import type { CameraEntity, CharacterEntity, PropEntity, Vec3 } from '../../../document/types.ts';
import type { Beat } from '../../../../tools/longFilms/kit.ts';
import type { Answer } from '../../../../tools/longFilms/reactions.ts';
import type { LongFilm } from '../../../../tools/longFilms/kit.ts';
import type { ManPosture } from '../../../../tools/longFilms/reactions.ts';
import type { ShotSet } from '../../../../tools/longFilms/shots.ts';
import type { FartGirlId, GuyId, PositionId } from '../../core/contracts.ts';
import type { DressLevel, HisLook } from '../../core/types.ts';
import type { Her } from '../../session/bareSafe.ts';

export interface StageInput {
  t: LongFilm;
  him: HisLook;
  dress: DressLevel;
  position: PositionId;
  /** The girls of the session in turn order (the first starts). */
  girls: readonly FartGirlId[];
  guys: readonly GuyId[];
  /** The session timeline's length (blocks that run the whole session). */
  duration: number;
  /** Where the position happens when it has several places (the floor face-sit: 'rug', 'kitchen'; stages/floorPlaces.ts). */
  place?: string;
}

export interface Stage {
  man: CharacterEntity;
  /** The session's girls (entities), in turn order. */
  girls: CharacterEntity[];
  /** The other guys in the scene (the board game's second victim). */
  guys: CharacterEntity[];
  shots: ShotSet;
  opening: CameraEntity;
  /** His eyes (null: this position has no POV). */
  pov: CameraEntity | null;
  posture: ManPosture;
  /** The girl on his face now (face-sits), else null. */
  rider: CharacterEntity | null;
  /** Her seat height on him (attachment.offset.y) for the reactions' lift. */
  riderY: number;
  /** The box the farts go into (fart box), else none. */
  box?: PropEntity;
  /** After each beat: F39's settle (her lift on his face capped, his lying smell bodies scaled). */
  settle?: (from: number) => void;
  /** After every write of the camera track (the closet's walls follow the camera on air). */
  afterCuts?: (cuts: ReadonlyArray<{ camera: CameraEntity; at: number }>) => void;
  /** His answer written by the stage itself (a pose the reactions do not cover: lying on his front), sniffing first. */
  react?: (b: Beat, event: SceneEvent, answer: Answer) => void;
  /** The board game: each girl sits on her own man; his answer and the settle go to the man under her. */
  victimOf?: (girl: CharacterEntity) => { man: CharacterEntity; rider: CharacterEntity | null; riderY: number };
  /** Turns: `girl` takes her place on him at scene time `at` (behind a cut); the previous one steps to the side. */
  swap?: (girl: CharacterEntity, at: number) => void;
  /** Where the girls sit and face (the Bare camera check, session/bareSafe.ts); none under a blanket. */
  bare?: Her[];
  /** His face (the position's centre: the lights' room, the faint's close-up). */
  focus: Vec3;
  /** Where he stands in free roam after the session, facing (degrees). */
  after: { x: number; z: number; yaw: number };
  /** Where each girl goes in free roam after it (an activity near the stage). */
  afterActivity: 'tv' | 'phone' | 'bed_phone' | 'eat' | 'game_desk' | 'cook';
}

export type StageBuilder = (input: StageInput) => Stage;

/**
 * The entity as the builder's document has it now: the live session's draft while it writes (a turn after the load),
 * the fresh entity while the stage is built. Writes to an entity after the load must go through this (the loaded
 * document is frozen).
 */
export function cur<T extends { id: string }>(t: LongFilm, e: T): T {
  return (t.doc.entities[e.id] as unknown as T | undefined) ?? e;
}

/** Every stage lens as it was aimed (the Bare check reads eye, target and lens; the entity keeps only a rotation). */
export const LENSES = new WeakMap<CameraEntity, { eye: Vec3; target: Vec3; mm: number }>();

/** A 16:9 camera from the kit (the game is played on a landscape screen). */
export function cam16(t: LongFilm, name: string, eye: Vec3, target: Vec3, mm: number): CameraEntity {
  const c = t.shotCamera(name, eye, target, mm);
  c.aspect = '16:9';
  LENSES.set(c, { eye, target, mm });
  return c;
}
