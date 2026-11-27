// The floor face-sit on the living room rug (S1's session, "Board game on faces" F39): he lies on his back with his head
// tipped back (clip.lie_head_back), she sits on his face facing his crown, the bury pass puts his face between her
// hips (tools/filmLook.ts); the 16:9 cameras see her only from the side, from behind, from above his legs or
// head-and-shoulders. With several girls the next one waits beside his head (a turn swaps them under a cut).
import type { CameraEntity, CharacterEntity, SceneDoc, Vec3 } from '../../../document/types.ts';
import { pose } from '../../../../tools/boxFilmBuilder.ts';
import { FACE_DEEPER } from '../../../../tools/filmLook.ts';
import { faceSit, floorLayBack } from '../../../../tools/partyFilm/attach.ts';
import type { ShotSet } from '../../../../tools/longFilms/shots.ts';
import { makeGirl, makeHim } from '../cast.ts';
import { cam16, type Stage, type StageInput } from './types.ts';

/** His face on the rug (the coffee table is pushed aside for the session), his feet toward +X. */
export const FACE: Vec3 = [-5.9, 0.26, 2.75];
export const FEET: Vec3 = [1, 0, 0];
const PELVIS: Vec3 = [FACE[0] + 0.53, 0, FACE[2]];
/** Her seat on his face before the bury pass, and how far she leans back (F39's values for a slim rider). */
const SEAT_Y = -0.03;
const SEAT_PITCH = -6;
/** F39's settle: on his face a sniff lifts her this much at most, and his lying smell bodies play at this share. */
const SNIFF_LIFT = 0.008;
const SNIFF_BODY = 0.3;
/** Where a girl waits for her turn: kneeling beside his head, on the couch side. */
const WAIT: Vec3 = [FACE[0] - 0.35, 0, FACE[2] - 0.75];

export function floorStage(o: StageInput): Stage {
  const t = o.t;
  for (const name of ['Coffee table', 'Books']) {
    const piece = t.doc.order.map((id) => t.doc.entities[id]).find((e) => e?.kind === 'prop' && e.name === name && e.cellId === 'living');
    if (piece) t.removePiece(piece.name);
  }
  const man = makeHim(t, o.him, o.dress, 'session');
  const girls = o.girls.map((g) => makeGirl(t, g, o.dress, 'session'));
  // He lies on his back, his head tipped back so his face (not his forehead) meets her seat.
  const lie = floorLayBack(PELVIS, FEET);
  // 1.5 cm up: lying flat his heels and shoulder blades went 3-4 cm under the floor (tools/gameProbe.ts).
  lie.offset = [0, 0.015, 0];
  man.attachment = structuredClone(lie);
  man.pose.clipId = 'clip.lie_back';
  man.transform.position = [...PELVIS];
  t.attachAt(man, 0, lie, pose(PELVIS, 0), 'clip.lie_back');
  t.block(man, 'head', 'clip.lie_head_back', 0, o.duration - 1, { loop: true, blendIn: 0, blendOut: 0.4 });
  t.lookAt(man, [FACE[0] - 0.2, 1.5, FACE[2]]);
  const her = girls[0]!;
  seatOnFace(t, her, man, 0);
  girls.slice(1).forEach((g, i) => waitBeside(t, g, i, 0));
  t.lookAt(her, [FACE[0] - 1.2, 0.4, FACE[2]]);
  t.expression(her, 'expr_smirk', 0.4, 3.0, 0.7);
  t.riderY = SEAT_Y;
  const shots = cameras(t);
  const riderY = SEAT_Y - FACE_DEEPER;
  const settled = new Set<string>();
  let rider: CharacterEntity = her;
  const stage: Stage = {
    man, girls, guys: [], shots, opening: shots.wide, pov: povCamera(t, man, her), posture: 'lying', rider, riderY,
    focus: FACE, after: { x: -4.3, z: 2.55, yaw: 180 }, afterActivity: 'tv',
    bare: [{ at: [FACE[0] + 0.07, 0.35, FACE[2]], facing: [-1, 0, 0], shoulderY: 0.85 }],
    settle: (from) => settle(t.doc, rider, man, riderY, from, settled),
    swap: (g, at) => {
      if (g === rider) return;
      const i = girls.indexOf(rider);
      waitBeside(t, rider, Math.max(0, i - 1), at);
      seatOnFace(t, g, man, at);
      rider = g;
      stage.rider = g;
    },
  };
  return stage;
}

/** She sits on his face, facing his crown, from scene time `at`. */
function seatOnFace(t: StageInput['t'], her: CharacterEntity, man: CharacterEntity, at: number): void {
  const seat = faceSit(man.id, 'crown', SEAT_Y);
  seat.rotationDeg = { yaw: 0, pitch: SEAT_PITCH, roll: 0 };
  const stand: Vec3 = [FACE[0] - 0.7, 0, FACE[2] + 0.6];
  if (at < 0.05) {
    her.attachment = structuredClone(seat);
    her.pose.clipId = 'clip.sit_couch';
    her.transform.position = [...stand];
    her.transform.rotationDeg = [0, -90, 0];
  }
  t.attachAt(her, at, seat, pose(stand, -90), 'clip.sit_couch');
  t.keys(her.id, 'attachment.offset.y', [[at, SEAT_Y]]);
}

/** She waits for her turn, kneeling beside his head (the couch side), from scene time `at`. */
function waitBeside(t: StageInput['t'], g: CharacterEntity, slot: number, at: number): void {
  const spot: Vec3 = [WAIT[0] + slot * 0.75, 0, WAIT[2]];
  if (at < 0.05) {
    g.attachment = null;
    g.transform.position = [...spot];
    g.transform.rotationDeg = [0, 180, 0];
    g.pose.clipId = 'clip.idle_breathing';
  }
  t.attachAt(g, at, null, pose(spot, 180), 'clip.idle_breathing');
  t.place(g, at, spot, 180);
}

/** The 16:9 station: every lens south of the line through his body (the couch is north) or behind her. */
function cameras(t: StageInput['t']): ShotSet {
  const [sx, , z] = FACE;
  const cam = (name: string, eye: Vec3, target: Vec3, mm: number): CameraEntity => cam16(t, name, eye, target, mm);
  return {
    wide: cam('The two of them · wide', [sx + 0.95, 2.0, z + 2.15], [sx + 0.45, 0.42, z], 20),
    twoShot: cam('Side on', [sx + 0.35, 1.05, z + 2.0], [sx + 0.3, 0.45, z], 24),
    profileL: cam('His side profile', [sx + 0.06, 0.36, z + 1.3], [sx - 0.03, 0.24, z], 40),
    profileTight: cam('His side profile, tight', [sx + 0.05, 0.33, z + 0.95], [sx - 0.03, 0.24, z], 50),
    face: cam('His face, from behind her', [sx + 0.5, 0.62, z + 0.62], [sx, 0.3, z], 28),
    front: cam('Her, from the side', [sx + 0.1, 1.0, z + 1.35], [sx - 0.15, 0.62, z], 28),
    // Head and shoulders only (she faces this way; Bare is below): a long lens on her face, from a metre.
    herFace: cam('Her face', [sx - 0.95, 0.98, z + 0.45], [sx - 0.08, 0.95, z], 45),
    feet: cam('His legs', [sx + 1.85, 0.6, z + 1.15], [sx + 0.85, 0.2, z], 40),
    overShoulder: cam('Over her shoulder', [sx + 0.5, 1.28, z + 0.28], [sx - 0.08, 0.3, z], 26),
  };
}

/**
 * His eyes (POV, off with Bare): her seat covers his face, so the lens rides just above his chin (a little toward his
 * feet and up, clear of his own head) and looks up along her back to her head.
 */
function povCamera(t: StageInput['t'], man: CharacterEntity, her: CharacterEntity): CameraEntity {
  const c = cam16(t, 'His eyes', [FACE[0] + 0.14, FACE[1] + 0.12, FACE[2]], [FACE[0] - 0.1, 1.05, FACE[2]], 20);
  c.near = 0.03;
  c.follow = { targetId: man.id, offset: [FEET[0] * 0.14, 0.12, FEET[2] * 0.14], space: 'world', smoothing: 0 };
  c.lookAt = { targetId: her.id, bone: 'head' };
  return c;
}

/**
 * F39's settle on what a beat wrote from `from` on: her seat never lifts more than SNIFF_LIFT over his face (the
 * kit's sniff left his face 4-6 cm under her), his lying smell bodies at SNIFF_BODY (each block scaled once).
 */
export function settle(doc: SceneDoc, rider: CharacterEntity, man: CharacterEntity, riderY: number, from: number, settled: Set<string>): void {
  for (const k of doc.timeline.tracks[rider.id]?.params?.['attachment.offset.y'] ?? []) {
    if (k.t >= from) k.value = Math.round(Math.min(k.value, riderY + SNIFF_LIFT) * 10000) / 10000;
  }
  for (const b of doc.timeline.tracks[man.id]?.layers?.additive ?? []) {
    if (!b.smell?.body || b.start < from || settled.has(b.id)) continue;
    settled.add(b.id);
    b.smell.body.scale = Math.round(b.smell.body.scale * SNIFF_BODY * 1000) / 1000;
  }
}
