// A session's stage (docs/GAME_PLAN.md §5, §7.1, §10): one position set up in a session document by the film kit, the
// way the films set it up (tools/longFilms): where he is (on the floor, on the bed, in a box, behind her stool), where
// each girl is (on his face, on the lid, on the stool, waiting beside), the position's 16:9 film camera set (never a
// bare woman from the front below the shoulders: session/bareSafe.ts), his POV (off with Bare), and what the live beats
// need (his posture for the reactions, the girl on him, her seat height, the box the farts go into, the settle).
import type { CameraEntity, CharacterEntity, PropEntity, Vec3 } from '../../../document/types.ts';
import type { LongFilm } from '../../../../tools/longFilms/kit.ts';
import type { ManPosture } from '../../../../tools/longFilms/reactions.ts';
import type { ShotSet } from '../../../../tools/longFilms/shots.ts';
import type { FartGirlId, GuyId, PositionId } from '../../core/contracts.ts';
import type { DressLevel, HisLook } from '../../core/types.ts';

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
  /** Turns: `girl` takes her place on him at scene time `at` (behind a cut); the previous one steps to the side. */
  swap?: (girl: CharacterEntity, at: number) => void;
  /** His face (the position's centre: the lights' room, the faint's close-up). */
  focus: Vec3;
  /** Where he stands in free roam after the session, facing (degrees). */
  after: { x: number; z: number; yaw: number };
  /** Where each girl goes in free roam after it (an activity near the stage). */
  afterActivity: 'tv' | 'phone' | 'bed_phone' | 'eat' | 'game_desk';
}

export type StageBuilder = (input: StageInput) => Stage;

/** A 16:9 camera from the kit (the game is played on a landscape screen). */
export function cam16(t: LongFilm, name: string, eye: Vec3, target: Vec3, mm: number): CameraEntity {
  const c = t.shotCamera(name, eye, target, mm);
  c.aspect = '16:9';
  return c;
}
