// The fart box ("Game night" S4/S5, "Box roulette"): in the bedroom's free east half, the glass head box (yaw 0: its
// front south, his body along −X); he lies on his back with his head in it (10 cm further in than the anchor, his head
// in the box's centre); she sits on the lid over the hole facing south; the farts go into the box (the gas builds up in
// it). The ones waiting stand north of the box, behind her. Cameras from the north (behind her and the ones waiting),
// from the side, down the hole or low through the glass; her face head-and-shoulders.
import type { CameraEntity, CharacterEntity, PropEntity, Vec3 } from '../../../document/types.ts';
import { pose } from '../../../../tools/boxFilmBuilder.ts';
import type { ShotSet } from '../../../../tools/longFilms/shots.ts';
import { makeGirl, makeHim } from '../cast.ts';
import { aimPov, povCamera } from './pov.ts';
import { cam16, cur, type Stage, type StageInput } from './types.ts';

const BOX_AT: Vec3 = [3.3, 0, 2.9];
/** The hole in the lid (8 cm toward his neck, −X) and his face under it. */
const HOLE: Vec3 = [3.22, 0.42, 2.9];
const FACE: Vec3 = [3.22, 0.27, 2.9];
/** In front of the box (south), her back to it: where she sits down from. */
const STAND: Vec3 = [3.22, 0, 3.45];
const WAIT: Vec3 = [3.75, 0, 1.75];
/**
 * His lie on the box's anchor: 7 cm further in than it, his head under the hole (W5: 10 cm put his shoulders 1 to 1.5 cm
 * past the box's neck-side frame, inside the glass; tools/gameProbe.ts --position fart_box: his nose 2 to 8.4 cm off
 * the hole's centre, radius 11 cm).
 */
const BOX_LIE: Vec3 = [0, 0, -0.07];

export function boxStage(o: StageInput): Stage {
  const t = o.t;
  const box: PropEntity = t.prop('prop.hollow_box_head_glass', 'Glass prank box', BOX_AT, 0);
  const man = makeHim(t, o.him, o.dress, 'session');
  const girls = o.girls.map((g) => makeGirl(t, g, o.dress, 'session'));
  const lie = t.seatOn(box.name, 'lie_head_in', 'clip.lie_back', { offset: BOX_LIE });
  man.attachment = structuredClone(lie);
  man.pose.clipId = 'clip.lie_back';
  t.attachAt(man, 0, lie, pose([2.3, 0, 3.6], 90), 'clip.lie_back');
  const onLid = (her: CharacterEntity, at: number): void => {
    const seat = t.seatOn(box.name, 'sit_hole', 'clip.sit_couch');
    if (at < 0.05) {
      her.attachment = structuredClone(seat);
      her.pose.clipId = 'clip.sit_couch';
    }
    t.attachAt(her, at, seat, pose(STAND, 0), 'clip.sit_couch');
    t.keys(her.id, 'attachment.offset.y', [[at, 0]]);
    t.lookAt(cur(t, her), [3.2, 1.0, 4.8]);
  };
  const wait = (her: CharacterEntity, slot: number, at: number): void => {
    const spot: Vec3 = [WAIT[0] + slot * 0.65, 0, WAIT[2]];
    if (at < 0.05) {
      her.attachment = null;
      her.transform.position = [...spot];
      her.transform.rotationDeg = [0, 160, 0];
      her.pose.clipId = 'clip.idle_breathing';
    }
    t.attachAt(her, at, null, pose(spot, 160), 'clip.idle_breathing');
    t.place(her, at, spot, 160);
  };
  onLid(girls[0]!, 0);
  girls.slice(1).forEach((g, i) => wait(g, i, 0));
  t.expression(girls[0]!, 'expr_smirk', 0.4, 2.2, 0.8);
  t.expression(man, 'expr_hold_breath', 0.6, 2.4, 0.9);
  const shots = cameras(t);
  let current: CharacterEntity = girls[0]!;
  // His eyes in the box: from his brow up at her seat on the hole, the glass walls and the room round it. W5: her seat in
  // the frame's top part and the frame's top to the north, so the lens leans south: through the front glass at her legs
  // and the room (aimed at her seat it saw her alone).
  const pov = povCamera(t, man, girls[0]!, { eyes: FACE, offset: [0.1, 0.05, 0], bone: 'pelvis', frame: [0, 0.55], up: [0, 0, -1], mm: 18 });
  return {
    man, girls, guys: [], shots, opening: shots.wide, pov, posture: 'headbox', rider: null, riderY: 0, box,
    focus: FACE, after: { x: 2.4, z: 4.3, yaw: 90 }, afterActivity: 'phone',
    bare: [{ at: [HOLE[0], 0.47, HOLE[2]], facing: [0, 0, 1], shoulderY: 0.95 }],
    swap: (g, at) => {
      if (g === current) return;
      wait(current, Math.max(0, girls.indexOf(current) - 1), at);
      onLid(g, at);
      aimPov(t, pov, g);
      current = g;
    },
  };
}

/** From the north (behind her), the side, down the hole, low through the glass; her face to her shoulders. */
function cameras(t: StageInput['t']): ShotSet {
  const cam = (n: string, eye: Vec3, target: Vec3, mm: number): CameraEntity => cam16(t, n, eye, target, mm);
  return {
    wide: cam('The box · wide, from the north', [3.25, 1.95, 1.05], [2.9, 0.3, 3.2], 18),
    face: cam('His face through the glass', [HOLE[0] + 0.02, 0.42, BOX_AT[2] - 0.59], [HOLE[0] + 0.02, 0.24, HOLE[2]], 30),
    profileL: cam('His side profile through the glass', [HOLE[0] - 0.05, 0.3, BOX_AT[2] - 0.7], [HOLE[0] - 0.05, 0.25, HOLE[2]], 55),
    top: cam('Down the hole', [HOLE[0] - 0.2, 1.25, HOLE[2]], [FACE[0] + 0.08, FACE[1], FACE[2]], 40),
    overShoulder: cam('From behind her', [HOLE[0] - 0.02, 0.95, BOX_AT[2] - 0.65], [HOLE[0], 0.5, HOLE[2] + 0.1], 32),
    front: cam('The box, close, from the side', [4.05, 0.6, 2.85], [HOLE[0] + 0.03, 0.32, HOLE[2] + 0.05], 30),
    feet: cam('His legs', [1.35, 0.55, 2.2], [2.35, 0.25, 2.95], 26),
    // W5: a little higher and longer (the frame's foot at her shoulders: with Bare nothing below them).
    herFace: cam('Her face', [3.27, 1.22, 3.85], [3.19, 1.21, 2.95], 55),
    twoShot: cam('Side on', [2.85, 0.75, 1.2], [3.1, 0.55, 2.9], 28),
  };
}
