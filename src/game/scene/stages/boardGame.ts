// The board game on faces ("Board game on faces", tools/longFilms/boardGame.ts, F39's measured values): the coffee table
// turned with its long side along z and the board game on it; he and Luca lie on their backs end to end, their heads
// toward the table, heads tipped back; the girls sit on their faces facing each other across the table (the floor
// crown seat). Every girl farts on the man under her (her answer goes to him); turns alternate. All the cameras are south
// (between the table and the TV), behind or above-behind a girl, or her face head-and-shoulders.
import type { CameraEntity, CharacterEntity, Vec3 } from '../../../document/types.ts';
import { pose } from '../../../../tools/boxFilmBuilder.ts';
import { faceSit, floorLayBack } from '../../../../tools/partyFilm/attach.ts';
import type { ShotSet } from '../../../../tools/longFilms/shots.ts';
import { makeGirl, makeGuy, makeHim } from '../cast.ts';
import { settle } from './floor.ts';
import { povCamera } from './pov.ts';
import { cam16, type Stage, type StageInput } from './types.ts';

const TABLE: Vec3 = [-4.6, 0.012, 3.0];
const BOARD: Vec3 = [-4.6, 0.402, 3.0];
const Z = 3.0;
/** Her hips over his face: west (him) facing +X, east (Luca) facing −X. */
const SEAT_X = [-5.52, -3.68] as const;
const FACING = [90, -90] as const;
const DIR = [1, -1] as const;
const FEET: readonly Vec3[] = [[-1, 0, 0], [1, 0, 0]];
const pelvis = (i: number): Vec3 => [Math.round((SEAT_X[i]! + FEET[i]![0] * 0.53) * 1000) / 1000, 0, Z];
const face = (i: number): Vec3 => [SEAT_X[i]!, 0.26, Z];
const SEAT_Y = [-0.035, -0.025] as const;
const SEAT_PITCH = [-8, -5] as const;
/** Where a girl stands up to (and a third one waits): south of her man, toward the TV. */
const UP_AT: readonly Vec3[] = [[-5.85, 0, 3.75], [-3.35, 0, 3.75]];

export function boardGameStage(o: StageInput): Stage {
  const t = o.t;
  const table = t.piece('Coffee table');
  table.transform.position = [...TABLE];
  table.transform.rotationDeg = [0, 0, 0];
  for (const p of ['Books', 'Rug', 'Side table', 'Vase']) t.removePiece(p);
  t.prop('prop.board_game', 'Board game', BOARD, 12);
  const him = makeHim(t, o.him, o.dress, 'session');
  const luca = makeGuy(t, o.guys[0] ?? 'luca', o.dress, 'session');
  const men = [him, luca];
  const girls = o.girls.map((g) => makeGirl(t, g, o.dress, 'session'));
  men.forEach((m, i) => {
    const lie = floorLayBack(pelvis(i), FEET[i]!);
    m.attachment = structuredClone(lie);
    m.pose.clipId = 'clip.lie_back';
    m.transform.position = [...pelvis(i)];
    t.attachAt(m, 0, lie, pose(pelvis(i), 0), 'clip.lie_back');
    t.lookAt(m, [face(i)[0], 1.5, Z]);
    t.block(m, 'head', 'clip.lie_head_back', 0, o.duration - 1, { loop: true, blendIn: 0, blendOut: 0.4 });
  });
  // The first two girls on the faces (a third waits by the TV).
  const riderOf = new Map<CharacterEntity, number>();
  girls.forEach((w, i) => {
    if (i < 2) {
      const seat = faceSit(men[i]!.id, 'crown', SEAT_Y[i]);
      seat.rotationDeg = { yaw: 0, pitch: SEAT_PITCH[i]!, roll: 0 };
      w.attachment = structuredClone(seat);
      w.pose.clipId = 'clip.sit_couch';
      w.transform.position = [...UP_AT[i]!];
      w.transform.rotationDeg = [0, FACING[i]!, 0];
      t.attachAt(w, 0, seat, pose(UP_AT[i]!, FACING[i]!), 'clip.sit_couch');
      t.keys(w.id, 'attachment.offset.y', [[0, SEAT_Y[i]!]]);
      t.lookAt(w, [BOARD[0], 0.5, BOARD[2]]);
      t.expression(w, 'expr_smile', 0.3, 3.0, 0.4);
      riderOf.set(w, i);
    } else {
      w.attachment = null;
      w.transform.position = [-4.6, 0, 4.5];
      w.transform.rotationDeg = [0, 180, 0];
      w.pose.clipId = 'clip.idle_breathing';
    }
  });
  const shots = cameras(t, 0);
  const settled = new Set<string>();
  let current: CharacterEntity = girls[0]!;
  const victim = (g: CharacterEntity): { man: CharacterEntity; rider: CharacterEntity | null; riderY: number } => {
    const i = riderOf.get(g) ?? 0;
    return { man: men[i]!, rider: g, riderY: SEAT_Y[i]! - 0.04 };
  };
  return {
    // His eyes: 14 cm behind her (her seat covers them; she faces his crown), up her back; on the girl on him only.
    man: him, girls, guys: [luca], shots, opening: shots.wide,
    pov: povCamera(t, him, girls[0]!, { eyes: face(0), offset: [FEET[0]![0] * 0.15, 0.05, 0], bone: 'spine_03', frame: [0, 0.3], up: [FEET[0]![0], 0, 0], mm: 13 }), posture: 'lying', rider: girls[0]!, riderY: SEAT_Y[0] - 0.04,
    focus: face(0), after: { x: -4.6, z: 4.3, yaw: 0 }, afterActivity: 'tv',
    bare: [{ at: [SEAT_X[0] + 0.07, 0.35, Z], facing: [1, 0, 0], shoulderY: 0.83 }, { at: [SEAT_X[1] - 0.07, 0.35, Z], facing: [-1, 0, 0], shoulderY: 0.83 }],
    victimOf: victim,
    settle: (from) => {
      const v = victim(current);
      settle(t.doc, current, v.man, v.riderY, from, settled);
    },
    // A turn: the other girl farts (nobody moves); the cuts favour her man.
    swap: (g) => {
      current = g;
    },
  };
}

/** The station round seat `i` (his face; 1: Luca's) plus the group shots (exported: E2B bakes Luca's beats from his). */
export function cameras(t: StageInput['t'], i: number): ShotSet {
  const cam = (n: string, eye: Vec3, target: Vec3, mm: number): CameraEntity => cam16(t, n, eye, target, mm);
  const sx = SEAT_X[i]!;
  const d = DIR[i]!;
  return {
    wide: cam('The game · wide, from above the TV', [-4.6, 2.05, 5.05], [-4.6, 0.4, 3.0], 20),
    twoShot: cam('Both girls · side on', [-4.6, 1.75, 4.75], [-4.6, 0.45, 3.0], 22),
    top: cam('The board', [-4.6, 1.5, 3.25], [-4.6, 0.4, 3.0], 40),
    profileL: cam('His side profile', [sx - d * 0.06, 0.36, Z + 1.3], [sx + d * 0.03, 0.24, Z], 40),
    // A longer lens than the film's 28 mm: the other girl, facing this way across the table, stays out of the frame.
    face: cam('His face', [sx - d * 0.6, 0.66, Z + 0.75], [sx, 0.3, Z], 45),
    front: cam('Her, from the side', [sx - d * 0.1, 1.0, 4.35], [sx + d * 0.15, 0.62, Z], 28),
    herFace: cam('Her face', [sx + d * 0.9, 0.72, Z + 0.5], [sx + d * 0.12, 0.84, Z], 45),
    feet: cam('His legs', [sx - d * 1.85, 0.6, 4.15], [sx - d * 0.85, 0.2, Z], 40),
  };
}
