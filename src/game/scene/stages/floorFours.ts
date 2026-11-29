// Her on all fours over his face on the floor (W5; docs/work/W5-box-and-closet.md, "also make her go on all fours"):
// the floor face-sit's places (stages/floorPlaces.ts: the living room rug, the kitchen floor), him on his back as there
// (floorLie, his head tipped back), her on all fours over his face facing his feet: seated on his face as the floor
// face-sit seats her (her hips at his face; the film look's bury pass on it) with `clip.all_fours` and the Fit layer's
// 'kneeling' legs (follow-up #64: her knees on the floor outside him, the shins back along it beside his head), her
// hands keyed onto his belly (as the films key a hand onto a body part). Measured with tools/gameProbe.ts --position
// all_fours --place rug|kitchen: his nose 0.9 to 2.7 cm from her, never in. (A 'kneel' on him, as the closet's, stood
// her hips 10 cm over his face: the clip's hips stand 0.42 m over its knees; lowered, the kneeling legs went through
// the floor; her hands on Auto went 5 to 8 cm into it.) The place's lenses (beside her, behind her, above), her face
// from her side (Bare-safe: on all fours a lens in front of her sees her chest), his eyes up at her.
import type { Attachment } from '../../../interaction/attachment/model.ts';
import { DEFAULT_FIT } from '../../../interaction/fit/layer.ts';
import type { HandRestPart } from '../../../animation/hands/targets.ts';
import { limbsOf } from '../../../animation/limbs.ts';
import type { CameraEntity, CharacterEntity, Vec3 } from '../../../document/types.ts';
import { pose } from '../../../../tools/boxFilmBuilder.ts';
import { FACE_DEEPER } from '../../../../tools/filmLook.ts';
import type { ShotSet } from '../../../../tools/longFilms/shots.ts';
import type { HisLook } from '../../core/types.ts';
import { makeGirl, makeHim } from '../cast.ts';
import { BEYOND_CROWN, floorLie, floorSeat, hisEyesAim, hisLook, settle } from './floor.ts';
import { type FloorLens, type FloorLensRole, FLOOR_LENSES, type FloorPlace, floorPlace, herYawOf, placeAt } from './floorPlaces.ts';
import { povCamera } from './pov.ts';
import { cam16, type Stage, type StageInput } from './types.ts';

/**
 * Her seat on his face on all fours (before the bury pass): its height, where her hands rest on him, and per body type
 * of his a correction of the height.
 */
export const FOURS = { y: -0.06, rest: 'belly' as HandRestPart, body: { normal: 0, skinny: 0, built: 0, fit: 0 } as Record<HisLook['body'], number> };

const r4 = (v: number): number => Math.round(v * 10000) / 10000;

/** Her root height for his body type. */
export const foursY = (body: HisLook['body']): number => r4(FOURS.y + (FOURS.body[body] ?? 0));

/** Her seat on his face for all fours, facing his feet (the floor face-sit's seat, the all-fours clip). */
export function foursSeat(manId: string, body: HisLook['body']): Attachment & { clipId: string } {
  const s = floorSeat(manId, body);
  s.offset = [0, foursY(body), 0];
  return { ...s, clipId: 'clip.all_fours' };
}

/**
 * The lenses that differ from the floor face-sit's (her body is lower and longer on all fours). No face lens: on all
 * fours her loose hair hangs round her face, and from her side or in front of her shoulder it filled the frame (her
 * smirk at the faint lands on her side shot).
 */
export const FOURS_LENSES: Partial<Record<FloorLensRole, Partial<FloorLens>>> = {
  front: { name: 'Her, from the side', eye: [0.25, 0.95, 1.3], target: [0.3, 0.36, 0], mm: 28 },
  overShoulder: { name: 'Over her back', eye: [-0.55, 1.2, 0.3], target: [0.2, 0.3, 0], mm: 26 },
};

/** The all-fours lenses a place changes again (the kitchen's side shot of her looked down onto the island). */
const FOURS_PLACE_LENSES: Partial<Record<FloorPlace['id'], Partial<Record<FloorLensRole, Partial<FloorLens>>>>> = {
  kitchen: { front: { eye: [-0.45, 0.95, 1.3] } },
};

/** The all-fours station's roles (the floor's but her face). */
export type FoursLensRole = Exclude<FloorLensRole, 'herFace'>;

/** The place's lenses for her on all fours: the floor station, the all-fours changes, the place's own. */
export function foursLenses(p: FloorPlace): Record<FoursLensRole, { name: string; eye: Vec3; target: Vec3; mm: number }> {
  const out = {} as Record<FoursLensRole, { name: string; eye: Vec3; target: Vec3; mm: number }>;
  for (const [role, base] of Object.entries(FLOOR_LENSES) as Array<[FloorLensRole, FloorLens]>) {
    if (role === 'herFace') continue;
    const l = { ...base, ...FOURS_LENSES[role], ...p.lenses[role], ...FOURS_PLACE_LENSES[p.id]?.[role] };
    out[role] = { name: l.name, eye: placeAt(p, l.eye), target: placeAt(p, l.target), mm: l.mm };
  }
  return out;
}

/** Her hips over his face and her shoulders' height on all fours (the Bare check). */
export const FOURS_HIPS = { along: 0.02, y: 0.34, shoulderY: 0.5 };

export function floorFoursStage(o: StageInput): Stage {
  const t = o.t;
  const p = floorPlace(o.place);
  for (const name of p.clear) {
    const piece = t.doc.order.map((id) => t.doc.entities[id]).find((e) => e?.kind === 'prop' && e.name === name && e.cellId === p.cell);
    if (piece) t.removePiece(piece.name);
  }
  const man = makeHim(t, o.him, o.dress, 'session');
  const girls = o.girls.map((g) => makeGirl(t, g, o.dress, 'session'));
  const { pelvis, lie } = floorLie(p);
  man.attachment = structuredClone(lie);
  man.pose.clipId = 'clip.lie_back';
  man.transform.position = [...pelvis];
  t.attachAt(man, 0, lie, pose(pelvis, 0), 'clip.lie_back');
  t.block(man, 'head', 'clip.lie_head_back', 0, o.duration - 1, { loop: true, blendIn: 0, blendOut: 0.4 });
  t.lookAt(man, hisLook(p));
  const her = girls[0]!;
  onAllFours(t, p, her, man, o.him.body);
  girls.slice(1).forEach((g, i) => aside(t, p, g, i));
  t.lookAt(her, placeAt(p, [0.9, 0.1, 0]));
  t.expression(her, 'expr_smirk', 0.4, 3.0, 0.7);
  // The film look's bury pass puts her seat 4 cm deeper (tools/filmLook.ts): the settle caps her lift from there.
  const riderY = r4(foursY(o.him.body) - FACE_DEEPER);
  t.riderY = foursY(o.him.body);
  const shots = cameras(t, p);
  const settled = new Set<string>();
  return {
    // His eyes up along her: her bottom over the frame's top, her back toward her head (straight up it was her alone).
    man, girls, guys: [], shots, opening: shots.wide, pov: povCamera(t, man, her, { ...hisEyesAim(p), bone: 'spine_02', frame: [0, 0.2] }),
    posture: 'lying', rider: her, riderY, focus: p.face, after: { ...p.after }, afterActivity: p.afterActivity,
    bare: [{ at: placeAt(p, [FOURS_HIPS.along, FOURS_HIPS.y, 0]), facing: [...p.feet], shoulderY: FOURS_HIPS.shoulderY }],
    settle: (from) => settle(t.doc, her, man, riderY, from, settled),
  };
}

/** She kneels on all fours over his face, facing his feet, from the start. */
function onAllFours(t: StageInput['t'], p: FloorPlace, her: CharacterEntity, man: CharacterEntity, body: HisLook['body']): void {
  const seat = foursSeat(man.id, body);
  const yaw = herYawOf(p);
  const stand = placeAt(p, [BEYOND_CROWN, 0, 0]);
  // Her arms as the clip has them, but for the keyed rest on his belly (Auto put her hands 5 to 8 cm into the floor).
  her.fit = { ...DEFAULT_FIT, ...her.fit, mode: 'kneeling', arms: 'off' };
  her.attachment = structuredClone(seat);
  her.pose.clipId = 'clip.all_fours';
  her.transform.position = [...stand];
  her.transform.rotationDeg = [0, yaw, 0];
  t.attachAt(her, 0, seat, pose(stand, yaw), 'clip.all_fours');
  t.keys(her.id, 'attachment.offset.y', [[0, seat.offset[1]]]);
  // Her hands on him (a keyed rest on a part of his body, as the films hold a wrist or a nose).
  const part = FOURS.rest;
  const limbs = limbsOf(her);
  her.limbs = { ...limbs, rests: [...limbs.rests, { t: 0, hand: 'l', target: { id: man.id, side: 'l', part } }, { t: 0, hand: 'r', target: { id: man.id, side: 'r', part } }] };
}

/** Another girl stands beside him (the lean session has one girl; the old runtime's turns stay on the face-sit). */
function aside(t: StageInput['t'], p: FloorPlace, g: CharacterEntity, slot: number): void {
  const spot = placeAt(p, [p.wait.at[0] + slot * p.wait.step, 0, p.wait.at[1]]);
  g.attachment = null;
  g.transform.position = [...spot];
  g.transform.rotationDeg = [0, p.wait.yaw, 0];
  g.pose.clipId = 'clip.idle_breathing';
  t.place(g, 0, spot, p.wait.yaw);
}

function cameras(t: StageInput['t'], p: FloorPlace): ShotSet {
  const l = foursLenses(p);
  const cam = (k: FoursLensRole): CameraEntity => cam16(t, l[k].name, l[k].eye, l[k].target, l[k].mm);
  return {
    wide: cam('wide'), twoShot: cam('twoShot'), profileL: cam('profileL'), profileTight: cam('profileTight'), face: cam('face'),
    front: cam('front'), feet: cam('feet'), overShoulder: cam('overShoulder'),
  };
}
