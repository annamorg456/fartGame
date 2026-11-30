// The seated and lying stagings of the Sniff cut scene (docs/GAME_PLAN.md §4.1): on the couch he sits down beside her
// and leans in (S1's staging, now with a slow dolly on the two-shot); at the desk or the dining table she stays in her
// chair and he kneels at its side by her hip (a dolly in at the desk, a truck along the table); on the bed
// she lies on her front with her phone and he kneels at the bedside by her hips (a crane down from the foot of the bed).
// He sniffs first, she looks at him with a smirk, his answer, he gets up in the wide.
import type { CharacterEntity, Vec3 } from '../../document/types.ts';
import { pose } from '../../../tools/boxFilmBuilder.ts';
import { floorKneel } from '../../../tools/partyFilm/attach.ts';
import type { LongFilm } from '../../../tools/longFilms/kit.ts';
import { add, type Cam, DEG, dressActivity, frame, type SniffInput, sniffAndReact, type StageResult, startStanding, up, walkStart } from './sniffKit.ts';

const round2 = (v: number): number => Math.round(v * 100) / 100;

/** On the couch: she sits; he sits down on the next seat and leans in to sniff. */
export function couch(t: LongFilm, man: CharacterEntity, her: CharacterEntity, o: SniffInput, cam: Cam): StageResult {
  const s = o.spot;
  const seatName = s.seat!.anchor;
  t.seat(her, s.seat!.piece, seatName, s.clip);
  dressActivity(her, o);
  const next = seatName === 'seat_middle' ? 'seat_left' : 'seat_middle';
  const seatX = { seat_left: -4.713, seat_middle: -5.3, seat_right: -5.887 } as const;
  const herX = seatX[seatName as keyof typeof seatX];
  const hisX = seatX[next as keyof typeof seatX];
  const approach: Vec3 = [hisX, 0, 2.45];
  const from = walkStart([o.himAt.x, 0, o.himAt.z], approach);
  const walkEnd = t.walkPath(man, [from, approach], 0.5, { clipId: 'clip.walk_happy', clipSpeed: 0.85, speed: 1.42, faceAfter: 0 });
  const sit = round2(walkEnd + 0.45);
  startStanding(t, man, o, from, approach);
  t.attachAt(man, sit, t.seatOn('Couch', next, 'clip.sit_couch'), pose(approach, 0), 'clip.sit_couch');
  const sniff = sit + 1.6;
  const react = sniff + 2.4;
  // The stand-up clip (1.03 s) plays before the key to free: 2.6 s leaves his answer 1.6 s seated on screen.
  const getUp = react + 2.6;
  t.attachAt(man, getUp, null, pose(approach, 0), 'clip.idle_breathing');
  t.lookAt(man, [herX, 0.55, 1.62]);
  // He leans in toward her (the sniff body), she looks at him. `dir`: the way from him to her along the couch.
  const dir = herX > hisX ? 1 : -1;
  sniffAndReact(t, man, sniff, react, o.enjoy, { family: 'sit', lean: 1.1 });
  t.lookAt(her, man);
  t.expression(her, 'expr_smirk', sniff + 0.9, 3.0, 0.95);
  const mid: Vec3 = [(herX + hisX) / 2, 0, 1.75];
  const opening = cam('Sniff · couch · the couch', [mid[0] + 0.4, 1.5, 4.3], [mid[0], 0.8, 1.9], 24);
  const two = cam('Sniff · couch · side by side', [mid[0], 0.95, 3.0], [mid[0], 0.75, 1.65], 30);
  // His face as he leans over to her: from beyond her, low, looking back at him.
  const face = cam('Sniff · couch · his face', [herX + dir * 0.5, 0.9, 2.5], [hisX + dir * 0.2, 0.82, 1.75], 38);
  const herFace = cam('Sniff · couch · her smirk', [hisX - dir * 0.2, 1.05, 2.7], [herX, 0.98, 1.72], 45);
  // His answer sitting up again (his head higher than in the lean): from beyond her, at his face's height.
  const answer = cam('Sniff · couch · his answer', [herX + dir * 0.35, 1.12, 2.6], [hisX, 1.06, 1.72], 40);
  const wide = cam('Sniff · couch · after', [mid[0] - 0.6, 1.6, 4.4], [mid[0], 0.9, 2.0], 22);
  t.cuts([
    { camera: opening, at: 0 },
    { camera: two, at: sit - 0.05 },
    { camera: face, at: sniff - 0.25 },
    { camera: herFace, at: sniff + 1.0 },
    { camera: answer, at: react - 0.15 },
    // The wide just before the stand-up clip starts (1.03 s before the key).
    { camera: wide, at: getUp - 1.1 },
  ]);
  t.move(two, 'dolly', sit, { duration: 1.5, intensity: 0.3 });
  return { duration: getUp + 1.6, opening, endAt: { x: approach[0], z: approach[2], yaw: 0 } };
}

/** The seat's world point and the sitter's facing (degrees) from the piece and the anchor. */
function seatPoint(t: LongFilm, pieceName: string): { at: Vec3; yaw: number } {
  const piece = t.piece(pieceName);
  return { at: [piece.transform.position[0], 0, piece.transform.position[2]], yaw: piece.transform.rotationDeg[1] };
}

/** At the desk or the dining table: she stays in her chair; he kneels at its side by her hip. */
export function seatedChair(t: LongFilm, man: CharacterEntity, her: CharacterEntity, o: SniffInput, cam: Cam): StageResult {
  const s = o.spot;
  t.seat(her, s.seat!.piece, s.seat!.anchor, s.clip);
  dressActivity(her, o);
  if (s.lookAt) t.lookAt(her, s.lookAt);
  const chair = seatPoint(t, s.seat!.piece);
  const { f, right: herRight } = frame(chair.yaw);
  const side = o.side ?? 1;
  const toHim: Vec3 = [herRight[0] * side, 0, herRight[2] * side];
  // Kneeling beside the chair, a little behind her hip, facing her.
  const kneelAt = add(add(chair.at, toHim, 0.62), f, -0.12);
  const approach = add(kneelAt, toHim, 0.35);
  const faceYaw = Math.atan2(-toHim[0], -toHim[2]) / DEG;
  const from = walkStart([o.himAt.x, 0, o.himAt.z], approach);
  const walkEnd = t.walkPath(man, [from, approach], 0.5, { clipId: 'clip.walk_happy', clipSpeed: 0.85, speed: 1.42, faceAfter: faceYaw });
  const kneel = round2(walkEnd + 0.45);
  startStanding(t, man, o, from, approach);
  t.attachAt(man, kneel, floorKneel(kneelAt, [-toHim[0], 0, -toHim[2]], 'clip.kneel'), pose(approach, faceYaw), 'clip.kneel');
  const sniff = kneel + 1.2;
  const react = sniff + 2.4;
  const getUp = react + 2.0;
  t.attachAt(man, getUp, null, pose(approach, faceYaw), 'clip.idle_breathing');
  t.lookAt(man, up(chair.at, 0.55));
  sniffAndReact(t, man, sniff, react, o.enjoy, { family: 'kneel', lean: 0.6 });
  // She looks down at him (the look-at turns her head), then back to her screen or her plate.
  t.lookAt(her, man);
  t.expression(her, 'expr_smirk', sniff + 0.8, 3.0, 0.95);
  const desk = s.sniff === 'desk';
  const back: Vec3 = [-f[0], 0, -f[2]];
  const opening = cam(`Sniff · ${s.sniff} · the two of them`, up(add(add(chair.at, toHim, 2.0), back, 1.3), 1.5), up(add(chair.at, toHim, 0.3), 0.75), 24);
  const seat = cam(`Sniff · ${s.sniff} · her seat`, up(add(add(chair.at, toHim, 0.8), back, 0.9), 0.75), up(chair.at, 0.55), 32);
  const face = cam(`Sniff · ${s.sniff} · his face`, up(add(add(kneelAt, toHim, -0.25), f, 0.95), 1.0), up(kneelAt, 1.05), 38);
  const herFace = cam(`Sniff · ${s.sniff} · her smirk`, up(add(add(chair.at, toHim, 0.9), f, 0.85), 1.2), up(chair.at, 1.12), 42);
  const wide = cam(`Sniff · ${s.sniff} · after`, up(add(add(chair.at, toHim, 2.4), back, 1.6), 1.6), up(add(chair.at, toHim, 0.4), 0.9), 22);
  t.cuts([
    { camera: opening, at: 0 },
    { camera: seat, at: kneel - 0.05 },
    { camera: face, at: sniff - 0.25 },
    { camera: herFace, at: sniff + 1.0 },
    { camera: face, at: react - 0.15 },
    { camera: wide, at: getUp - 0.5 },
  ]);
  t.move(seat, desk ? 'dolly' : 'truck', kneel, { duration: 1.4, intensity: 0.4 });
  return { duration: getUp + 1.6, opening, endAt: { x: approach[0], z: approach[2], yaw: faceYaw } };
}

/**
 * On the bed ("Dutch oven: on her stomach", measured there): she lies on her front in the middle of the bed (lie_right
 * moved 0.4 m north), her feet swinging; he kneels on the bed's south side by her hips (the foot-end kneel moved there,
 * facing north) and bends down to them.
 */
export function onBed(t: LongFilm, man: CharacterEntity, her: CharacterEntity, o: SniffInput, cam: Cam): StageResult {
  const hers = t.seatOn('Bed', 'lie_right', 'clip.lay_front', { offset: [0.4, 0, 0] });
  her.attachment = structuredClone(hers);
  her.pose.clipId = hers.clipId;
  t.attachAt(her, 0, hers, pose([0.35, 0, 1.7], 180));
  t.block(her, 'base', 'clip.cov_prone_feet_swing', 0, 30, { loop: true, blendIn: 0, blendOut: 0 });
  dressActivity(her, o);
  // The bed's hips and face (bed-local → house: (−0.37 + z, y, 2.95 − x)).
  const hips: Vec3 = [-0.52, 0.72, 2.93];
  const herFace: Vec3 = [-1.22, 0.72, 2.93];
  const approach: Vec3 = [-0.5, 0, 4.2];
  const faceYaw = 180;
  const from = walkStart([o.himAt.x, 0, o.himAt.z], approach);
  const walkEnd = t.walkPath(man, [from, approach], 0.5, { clipId: 'clip.walk_happy', clipSpeed: 0.85, speed: 1.42, faceAfter: faceYaw });
  const kneel = round2(walkEnd + 0.45);
  startStanding(t, man, o, from, approach);
  const his = t.seatOn('Bed', 'kneel_foot', 'clip.cov_kneel_foot_search', { offset: [-0.62, 0, -1.07], yaw: -90 });
  t.attachAt(man, kneel, his, pose(approach, faceYaw), 'clip.cov_kneel_foot_search');
  const sniff = kneel + 1.4;
  const react = sniff + 2.4;
  const getUp = react + 2.0;
  t.attachAt(man, getUp, null, pose(approach, faceYaw), 'clip.idle_breathing');
  t.lookAt(man, hips);
  sniffAndReact(t, man, sniff, react, o.enjoy, { family: 'kneel', lean: 0.6 });
  t.lookAt(her, man);
  t.expression(her, 'expr_smirk', sniff + 0.8, 3.0, 0.95);
  const opening = cam('Sniff · bed · the bed', [2.6, 1.7, 4.6], [-0.4, 0.6, 2.95], 20);
  const foot = cam('Sniff · bed · from the foot', [1.5, 1.3, 3.3], [-0.5, 0.75, 3.0], 24);
  const side = cam('Sniff · bed · his side', [-0.3, 1.2, 4.35], [-0.5, 0.78, 3.1], 26);
  const herCam = cam('Sniff · bed · her smirk', [-0.4, 1.0, 1.75], herFace, 32);
  const hipCam = cam('Sniff · bed · over her hips', [0.35, 1.05, 4.2], hips, 32);
  t.cuts([
    { camera: opening, at: 0 },
    { camera: foot, at: kneel - 0.05 },
    { camera: hipCam, at: sniff - 0.25 },
    { camera: herCam, at: sniff + 1.0 },
    { camera: side, at: react - 0.15 },
    { camera: opening, at: getUp - 0.5 },
  ]);
  t.move(foot, 'pedestal', kneel, { duration: 1.5, intensity: 0.4, direction: -1 });
  return { duration: getUp + 1.6, opening, endAt: { x: approach[0], z: approach[2], yaw: faceYaw } };
}
