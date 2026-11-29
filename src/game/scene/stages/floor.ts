// The floor face-sit (S1's session, "Board game on faces" F39) where they are (stages/floorPlaces.ts): on the living
// room rug, or on the kitchen floor after a Sniff at the stove or the fridge. He lies on his back with his head tipped
// back (clip.lie_head_back); she squats on his face facing his feet, as the films seat her ("Three on his face",
// tools/longFilms/trioBed.ts: her feet flat beside his head, the 'crouching' leg mode), the bury pass puts his face
// between her back hips (tools/filmLook.ts); the 16:9 cameras see her only from the side, from behind, from above or
// head-and-shoulders. With several girls the next one waits beside him (a turn swaps them under a cut).
import type { Attachment } from '../../../interaction/attachment/model.ts';
import type { CameraEntity, CharacterEntity, SceneDoc, Vec3 } from '../../../document/types.ts';
import { pose } from '../../../../tools/boxFilmBuilder.ts';
import { FACE_DEEPER } from '../../../../tools/filmLook.ts';
import { faceSit, floorLayBack } from '../../../../tools/partyFilm/attach.ts';
import type { ShotSet } from '../../../../tools/longFilms/shots.ts';
import type { HisLook } from '../../core/types.ts';
import { makeGirl, makeHim } from '../cast.ts';
import { type FloorPlace, floorPlace, FLOOR_PLACES, herYawOf, placeAt, placeLenses } from './floorPlaces.ts';
import { aimPov, povCamera, type PovAim } from './pov.ts';
import { cam16, type Stage, type StageInput } from './types.ts';

/** His face on the rug (the coffee table is pushed aside for the session), his feet toward +X. */
export const FACE: Vec3 = FLOOR_PLACES.rug.face;
export const FEET: Vec3 = FLOOR_PLACES.rug.feet;
/**
 * Her seat facing his feet (game-runner/notes/W6.md D4, measured with tools/gameProbe.ts): the seat height on his face
 * before the bury pass (attachment.offset.y), the seat point up his spine_01 (faceSit's own is 0.608 m: her feet,
 * flat beside his head in the squat, then stand clear of his shoulders), how far she leans (pitch, degrees), and per
 * body type of his a correction of the height (the fit body's face rests half a centimetre further from her).
 */
export const FLOOR_SEAT = { y: -0.029, upSpine: 0.65, pitch: 0, body: { normal: 0, skinny: 0, built: 0, fit: -0.005 } as Record<HisLook['body'], number> };

/** Her seat height for his body type (before the bury pass). */
export const seatY = (body: HisLook['body']): number => Math.round((FLOOR_SEAT.y + (FLOOR_SEAT.body[body] ?? 0)) * 10000) / 10000;
/** F39's settle: on his face a sniff lifts her this much at most, and his lying smell bodies play at this share. */
const SNIFF_LIFT = 0.008;
const SNIFF_BODY = 0.3;
/**
 * Where she stands before she sits (the fallback of her seat keys, the lie-down cut scene's start): beyond his crown,
 * far enough that the first step of her walk toward him lands short of his head (game-runner/notes/W6.md D11).
 */
export const BEYOND_CROWN = -0.85;

/** His lying placement at a place: his pelvis and the floor attachment (his feet toward the place's feet). */
export function floorLie(p: FloorPlace): { pelvis: Vec3; lie: Attachment & { clipId: string } } {
  const pelvis = placeAt(p, [0.53, 0, 0]);
  const lie = floorLayBack(pelvis, p.feet);
  // 3 cm up: lying flat his heels and shoulder blades went 3-4 cm under the floor, and with his head tipped back the
  // back of his head 2 cm at 1.5 cm up (tools/gameProbe.ts); her seat rides his spine, so it rises with him.
  lie.offset = [0, 0.03, 0];
  return { pelvis, lie };
}

/** Her seat on his face, facing his feet (before the bury pass). */
export function floorSeat(manId: string, body: HisLook['body']): Attachment & { clipId: string } {
  const seat = faceSit(manId, 'feet', seatY(body));
  if (seat.autoFrame) seat.autoFrame.position = [0, FLOOR_SEAT.upSpine, 0.092];
  if (FLOOR_SEAT.pitch) seat.rotationDeg = { yaw: 0, pitch: FLOOR_SEAT.pitch, roll: 0 };
  return seat;
}

/** What she looks at on his face (his chest, ahead of her) and what he looks at (up past her, toward his crown). */
export const herLook = (p: FloorPlace): Vec3 => placeAt(p, [0.7, 0.2, 0]);
export const hisLook = (p: FloorPlace): Vec3 => placeAt(p, [-0.2, 1.5, 0]);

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
  const { pelvis, lie } = floorLie(p);
  man.attachment = structuredClone(lie);
  man.pose.clipId = 'clip.lie_back';
  man.transform.position = [...pelvis];
  t.attachAt(man, 0, lie, pose(pelvis, 0), 'clip.lie_back');
  t.block(man, 'head', 'clip.lie_head_back', 0, o.duration - 1, { loop: true, blendIn: 0, blendOut: 0.4 });
  t.lookAt(man, hisLook(p));
  const her = girls[0]!;
  const y = seatY(o.him.body);
  seatOnFace(t, p, her, man, 0, o.him.body);
  girls.slice(1).forEach((g, i) => waitBeside(t, p, g, i, 0));
  t.lookAt(her, herLook(p));
  t.expression(her, 'expr_smirk', 0.4, 3.0, 0.7);
  t.riderY = y;
  const shots = cameras(t, p);
  const riderY = y - FACE_DEEPER;
  const settled = new Set<string>();
  let rider: CharacterEntity = her;
  const stage: Stage = {
    man, girls, guys: [], shots, opening: shots.wide, pov: hisEyes(t, p, man, her), posture: 'lying', rider, riderY,
    focus: face, after: { ...p.after }, afterActivity: p.afterActivity,
    // Her hips on his face (the bury pass moves her 7 cm toward his feet), facing his feet.
    bare: [{ at: placeAt(p, [0.07, 0.35, 0]), facing: [...p.feet], shoulderY: 0.85 }],
    settle: (from) => settle(t.doc, rider, man, riderY, from, settled),
    swap: (g, at) => {
      if (g === rider) return;
      const i = girls.indexOf(rider);
      waitBeside(t, p, rider, Math.max(0, i - 1), at);
      seatOnFace(t, p, g, man, at, o.him.body);
      aimPov(t, stage.pov, g);
      rider = g;
      stage.rider = g;
    },
  };
  return stage;
}

/** She squats on his face, facing his feet, from scene time `at`. */
function seatOnFace(t: StageInput['t'], p: FloorPlace, her: CharacterEntity, man: CharacterEntity, at: number, body: HisLook['body']): void {
  const seat = floorSeat(man.id, body);
  const yaw = herYawOf(p);
  const stand = placeAt(p, [BEYOND_CROWN, 0, 0]);
  if (at < 0.05) {
    her.attachment = structuredClone(seat);
    her.pose.clipId = 'clip.sit_couch';
    her.transform.position = [...stand];
    her.transform.rotationDeg = [0, yaw, 0];
  }
  t.attachAt(her, at, seat, pose(stand, yaw), 'clip.sit_couch');
  t.keys(her.id, 'attachment.offset.y', [[at, seatY(body)]]);
  t.legs(her, at, 'crouching');
}

/** She waits for her turn beside him (on the rug by his head on the couch side), from scene time `at`. */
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
  if (at > 0.05) t.legs(g, at, 'auto');
}

/** The 16:9 station of the place (floorPlaces.ts: every lens beside her, behind her or above). */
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
 * Where his eyes' lens rides from his eyes: toward his feet and up, clear of her seat (W6 §4: she faces his feet). His
 * eyes are under her (his head tipped back, 9 cm toward his crown from `face`): the lens stands between her knees over
 * his chest, 0.35-0.6 m from her chest and face (from 0.3 m her top filled the frame).
 */
export const POV_OFFSET = { along: 0.55, up: 0.14 };

/**
 * His eyes' aim (the session's and the lie-down cut scene's POV, off with Bare): from POV_OFFSET up at her head, her
 * face in the frame's upper half, her chest under it. The frame's top leans toward his feet (the look-at's up): looking
 * almost straight up, world up flipped the frame over whenever her head crossed above the lens (W6 screenshots, the
 * sit-down), so her face reads the right way up as she looks down at him.
 */
export function hisEyesAim(p: FloorPlace): PovAim {
  const k = POV_OFFSET.along;
  // 28 mm: at 20 mm her hands on her thighs, beside the lens, filled the frame's edges.
  return { eyes: p.face, offset: [p.feet[0] * k, POV_OFFSET.up, p.feet[2] * k], bone: 'head', frame: [0, 0.25], up: [...p.feet], mm: 28 };
}

/** His eyes (POV, off with Bare): hisEyesAim. */
function hisEyes(t: StageInput['t'], p: FloorPlace, man: CharacterEntity, her: CharacterEntity): CameraEntity {
  return povCamera(t, man, her, hisEyesAim(p));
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
