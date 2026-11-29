// The floor face-sit (S1's session, "Board game on faces" F39) where they are (stages/floorPlaces.ts): on the living
// room rug, or on the kitchen floor after a Sniff at the stove or the fridge. He lies on his back with his head tipped
// back (clip.lie_head_back), she sits on his face facing his crown, the bury pass puts his face between her hips
// (tools/filmLook.ts); the 16:9 cameras see her only from the side, from behind, from above his legs or
// head-and-shoulders. With several girls the next one waits beside his head (a turn swaps them under a cut).
import type { CameraEntity, CharacterEntity, SceneDoc, Vec3 } from '../../../document/types.ts';
import { pose } from '../../../../tools/boxFilmBuilder.ts';
import { FACE_DEEPER } from '../../../../tools/filmLook.ts';
import { faceSit, floorLayBack } from '../../../../tools/partyFilm/attach.ts';
import type { ShotSet } from '../../../../tools/longFilms/shots.ts';
import { makeGirl, makeHim } from '../cast.ts';
import { type FloorPlace, floorPlace, FLOOR_PLACES, placeAt, placeLenses } from './floorPlaces.ts';
import { aimPov, povCamera } from './pov.ts';
import { cam16, type Stage, type StageInput } from './types.ts';

/** His face on the rug (the coffee table is pushed aside for the session), his feet toward +X. */
export const FACE: Vec3 = FLOOR_PLACES.rug.face;
export const FEET: Vec3 = FLOOR_PLACES.rug.feet;
/** Her seat on his face before the bury pass, and how far she leans back (F39's values for a slim rider). */
const SEAT_Y = -0.03;
const SEAT_PITCH = -6;
/** F39's settle: on his face a sniff lifts her this much at most, and his lying smell bodies play at this share. */
const SNIFF_LIFT = 0.008;
const SNIFF_BODY = 0.3;

export function floorStage(o: StageInput): Stage {
  const t = o.t;
  const p = floorPlace(o.place);
  const face = p.face;
  for (const name of p.clear) {
    const piece = t.doc.order.map((id) => t.doc.entities[id]).find((e) => e?.kind === 'prop' && e.name === name && e.cellId === p.cell);
    if (piece) t.removePiece(piece.name);
  }
  const man = makeHim(t, o.him, o.dress, 'session');
  const girls = o.girls.map((g) => makeGirl(t, g, o.dress, 'session'));
  // He lies on his back, his head tipped back so his face (not his forehead) meets her seat.
  const pelvis = placeAt(p, [0.53, 0, 0]);
  const lie = floorLayBack(pelvis, p.feet);
  // 1.5 cm up: lying flat his heels and shoulder blades went 3-4 cm under the floor (tools/gameProbe.ts).
  lie.offset = [0, 0.015, 0];
  man.attachment = structuredClone(lie);
  man.pose.clipId = 'clip.lie_back';
  man.transform.position = [...pelvis];
  t.attachAt(man, 0, lie, pose(pelvis, 0), 'clip.lie_back');
  t.block(man, 'head', 'clip.lie_head_back', 0, o.duration - 1, { loop: true, blendIn: 0, blendOut: 0.4 });
  t.lookAt(man, placeAt(p, [-0.2, 1.5, 0]));
  const her = girls[0]!;
  seatOnFace(t, p, her, man, 0);
  girls.slice(1).forEach((g, i) => waitBeside(t, p, g, i, 0));
  t.lookAt(her, placeAt(p, [-1.2, 0.4, 0]));
  t.expression(her, 'expr_smirk', 0.4, 3.0, 0.7);
  t.riderY = SEAT_Y;
  const shots = cameras(t, p);
  const riderY = SEAT_Y - FACE_DEEPER;
  const settled = new Set<string>();
  let rider: CharacterEntity = her;
  const stage: Stage = {
    man, girls, guys: [], shots, opening: shots.wide, pov: hisEyes(t, p, man, her), posture: 'lying', rider, riderY,
    focus: face, after: { ...p.after }, afterActivity: p.afterActivity,
    bare: [{ at: placeAt(p, [0.07, 0.35, 0]), facing: [-p.feet[0], 0, -p.feet[2]], shoulderY: 0.85 }],
    settle: (from) => settle(t.doc, rider, man, riderY, from, settled),
    swap: (g, at) => {
      if (g === rider) return;
      const i = girls.indexOf(rider);
      waitBeside(t, p, rider, Math.max(0, i - 1), at);
      seatOnFace(t, p, g, man, at);
      aimPov(t, stage.pov, g);
      rider = g;
      stage.rider = g;
    },
  };
  return stage;
}

/** She sits on his face, facing his crown, from scene time `at`. */
function seatOnFace(t: StageInput['t'], p: FloorPlace, her: CharacterEntity, man: CharacterEntity, at: number): void {
  const seat = faceSit(man.id, 'crown', SEAT_Y);
  seat.rotationDeg = { yaw: 0, pitch: SEAT_PITCH, roll: 0 };
  const stand = placeAt(p, [-0.7, 0, 0.6]);
  if (at < 0.05) {
    her.attachment = structuredClone(seat);
    her.pose.clipId = 'clip.sit_couch';
    her.transform.position = [...stand];
    her.transform.rotationDeg = [0, p.herYaw, 0];
  }
  t.attachAt(her, at, seat, pose(stand, p.herYaw), 'clip.sit_couch');
  t.keys(her.id, 'attachment.offset.y', [[at, SEAT_Y]]);
}

/** She waits for her turn beside his head (on the rug the couch side), from scene time `at`. */
function waitBeside(t: StageInput['t'], p: FloorPlace, g: CharacterEntity, slot: number, at: number): void {
  const spot = placeAt(p, [p.wait.at[0] + slot * p.wait.step, 0, p.wait.at[1]]);
  if (at < 0.05) {
    g.attachment = null;
    g.transform.position = [...spot];
    g.transform.rotationDeg = [0, p.wait.yaw, 0];
    g.pose.clipId = 'clip.idle_breathing';
  }
  t.attachAt(g, at, null, pose(spot, p.wait.yaw), 'clip.idle_breathing');
  t.place(g, at, spot, p.wait.yaw);
}

/** The 16:9 station of the place (floorPlaces.ts: every lens on the open side of his body or behind her). */
function cameras(t: StageInput['t'], p: FloorPlace): ShotSet {
  const l = placeLenses(p);
  const cam = (k: keyof typeof l): CameraEntity => cam16(t, l[k].name, l[k].eye, l[k].target, l[k].mm);
  return {
    wide: cam('wide'),
    twoShot: cam('twoShot'),
    profileL: cam('profileL'),
    profileTight: cam('profileTight'),
    face: cam('face'),
    front: cam('front'),
    // Head and shoulders only (she faces this way; Bare is below): a long lens on her face, from a metre.
    herFace: cam('herFace'),
    feet: cam('feet'),
    overShoulder: cam('overShoulder'),
  };
}

/**
 * His eyes (POV, off with Bare): her seat covers his face, so the lens rides just above his chin (a little toward his
 * feet and up, clear of his own head) and looks up along her back to her head.
 */
function hisEyes(t: StageInput['t'], p: FloorPlace, man: CharacterEntity, her: CharacterEntity): CameraEntity {
  return povCamera(t, man, her, { eyes: p.face, offset: [p.feet[0] * 0.14, 0.12, p.feet[2] * 0.14], bone: 'head' });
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
