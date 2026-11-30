// Bedtime on the bed (docs/GAME_PLAN.md §5): the bed face-sit ("Sleepover", "Three on his face": he lies on the bed's
// north half, lie_left, his face on the pillow, his head tipped back; she squats on his face facing his feet, east, as
// the films' fix F41 seats her: BED_SEAT, re-measured for the game's girl with tools/gameProbe.ts) and
// the dutch oven ("Dutch oven: on her side": she lies on her side on the south half, he lies on his front with his cheek
// on her hip, the duvet over them, the gas trapped under it and leaking at the hems). She is bare below in the face-sit
// with Bare, so every lens is south or north of her, or above and behind her (west); her face head-and-shoulders only.
import type { CameraEntity, CharacterEntity, Vec3 } from '../../../document/types.ts';
import type { Attachment } from '../../../interaction/attachment/model.ts';
import { pose } from '../../../../tools/boxFilmBuilder.ts';
import { FACE_DEEPER } from '../../../../tools/filmLook.ts';
import { faceSit } from '../../../../tools/partyFilm/attach.ts';
import type { HisLook } from '../../core/types.ts';
import type { ShotSet } from '../../../../tools/longFilms/shots.ts';
import { makeGirl, makeHim } from '../cast.ts';
import { settle } from './floor.ts';
import { LongFilm } from '../../../../tools/longFilms/kit.ts';
import { aimPov, povCamera, type PovAim } from './pov.ts';
import { cam16, cur, type Stage, type StageInput } from './types.ts';

/** His face on the pillow (lie_left, his head tipped back; the trio film's, measured). */
export const FACE: Vec3 = [-1.06, 0.85, 2.57];
/**
 * Her seat on his face (W4; the films' fix F41, tools/longFilms/trioBed.ts: "at 0.08 his whole head was 5 cm inside
 * her"): the seat height before the bury pass (attachment.offset.y; tools/filmLook.ts then lowers it 4 cm), the seat
 * point up his spine_01 (her feet flat beside his head in the squat, clear of his shoulders), per body type of his a
 * correction of the height. Measured with `npx tsx tools/gameProbe.ts --position bed_facesit` (game-runner/notes/W4.md).
 */
export const BED_SEAT = { y: 0.14, upSpine: 0.65, body: { normal: 0, skinny: -0.01, built: 0.005, fit: 0.005 } as Record<HisLook['body'], number> };

/** Her seat height on him for his body type (before the bury pass). */
export const bedSeatY = (body: HisLook['body']): number => Math.round((BED_SEAT.y + (BED_SEAT.body[body] ?? 0)) * 10000) / 10000;

/** Her seat on his face on the bed, facing his feet (before the bury pass). */
export function bedSeat(manId: string, body: HisLook['body']): Attachment & { clipId: string } {
  const seat = faceSit(manId, 'feet', bedSeatY(body));
  if (seat.autoFrame) seat.autoFrame.position = [0, BED_SEAT.upSpine, 0.092];
  return seat;
}
/** Where a girl waits: standing at the foot of the bed, facing it (out of the south wide's way). */
const WAIT: Vec3 = [1.35, 0, 3.75];
/** The dutch oven: his prone placement on lie_left ("Game night" S4: his head rests on her hip), her face, the hip. */
const PRONE = { offset: [0.36, 0, -0.55] as Vec3, yaw: 50 };
const HIP: Vec3 = [-0.37, 0.8, 3.18];
const HER_SIDE_FACE: Vec3 = [-1.0, 0.74, 3.38];
/**
 * Under the duvet (the user, 2026-11-30: "there should be a camera INSIDE the blankets, pointing at him"): every close
 * lens was outside and showed only the cloth. He lies with his cheek on her hip, his face turned to her legs (measured:
 * his eyes at (-0.40, 1.03, 3.23), facing (0.52, 0, 0.85)), so the lenses stand over her thigh, 0.3 m from him, looking
 * back at his face. She faces south: they are at her side or behind her line, more than 60 degrees off her front (the
 * Bare rule, tested). The bake keeps the cloth clear of them (tools/gamePack/duvetBake.ts), so they are set here only.
 */
export const DUVET_LENSES = {
  face: { name: 'Under the duvet · his face', eye: [-0.14, 1.12, 3.385] as Vec3, target: [-0.4, 0.89, 3.25] as Vec3, mm: 16 },
  tight: { name: 'Under the duvet · his face, tight', eye: [-0.13, 1.1, 3.37] as Vec3, target: [-0.41, 0.93, 3.245] as Vec3, mm: 20 },
  two: { name: 'Under the duvet · the two of them', eye: [0.03, 1.1, 3.36] as Vec3, target: [-0.5, 0.85, 3.28] as Vec3, mm: 15 },
  legs: { name: 'Under the duvet · from her legs', eye: [-0.03, 1.04, 3.3] as Vec3, target: [-0.41, 0.93, 3.25] as Vec3, mm: 17 },
} as const;
/** The dutch oven's girl for the Bare rule: her hips under him, facing south, lying. */
export const DUTCH_HER = { at: [-0.37, 0.72, 3.33] as Vec3, facing: [0, 0, 1] as Vec3, shoulderY: 0.72 };

/**
 * His eyes on the bed, as the floor's (stages/floor.ts hisEyesAim): her seat covers his eyes, so the lens rides 13 cm
 * toward his crown and looks up her back, the frame's top toward his crown (E3B: it stood over his chest, at her front).
 */
export const BED_POV: PovAim = { eyes: FACE, offset: [-0.13, 0.05, 0], bone: 'head', frame: [0, 0.45], up: [-1, 0, 0], mm: 13 };

/** He lies on his back on the bed's north half, his face on the pillow, his head tipped back (F41), from scene time 0. */
export function layOnBed(t: StageInput['t'], man: CharacterEntity, duration: number): void {
  t.seat(man, 'Bed', 'lie_left', 'clip.lie_back');
  t.attachAt(man, 0, t.seatOn('Bed', 'lie_left', 'clip.lie_back'), pose([0.3, 0, 1.9], 180), 'clip.lie_back');
  t.lookAt(man, [FACE[0], 1.95, FACE[2]]);
  // F41: his head tipped back under her (level, his forehead and scalp went into her seat).
  t.block(man, 'head', 'clip.lie_head_back', 0, duration - 1, { loop: true, blendIn: 0, blendOut: 0.4 });
}

export function bedStage(o: StageInput): Stage {
  const t = o.t;
  const man = makeHim(t, o.him, o.dress, 'session');
  const girls = o.girls.map((g) => makeGirl(t, g, o.dress, 'session'));
  layOnBed(t, man, o.duration);
  const seatY = bedSeatY(o.him.body);
  t.riderY = seatY;
  const onFace = (her: CharacterEntity, at: number): void => {
    const seat = bedSeat(man.id, o.him.body);
    if (at < 0.05) {
      her.attachment = structuredClone(seat);
      her.pose.clipId = 'clip.sit_couch';
    }
    t.attachAt(her, at, seat, pose([0.35, 0, 1.7], 180), 'clip.sit_couch');
    t.keys(her.id, 'attachment.offset.y', [[at, seatY]]);
    t.legs(cur(t, her), at, 'crouching');
    t.lookAt(cur(t, her), [0.6, 0.7, 2.57]);
  };
  const wait = (her: CharacterEntity, slot: number, at: number): void => {
    const spot: Vec3 = [WAIT[0] + slot * 0.6, 0, WAIT[2] - slot * 0.5];
    if (at < 0.05) {
      her.attachment = null;
      her.transform.position = [...spot];
      her.transform.rotationDeg = [0, -100, 0];
      her.pose.clipId = 'clip.idle_breathing';
    }
    t.attachAt(her, at, null, pose(spot, -100), 'clip.idle_breathing');
    t.place(her, at, spot, -100);
    if (at > 0.05) t.legs(cur(t, her), at, 'auto');
  };
  onFace(girls[0]!, 0);
  girls.slice(1).forEach((g, i) => wait(g, i, 0));
  t.expression(girls[0]!, 'expr_smirk', 0.4, 2.4, 0.85);
  t.expression(man, 'expr_hold_breath', 0.6, 2.4, 0.85);
  const shots = faceSitCameras(t);
  const settled = new Set<string>();
  let rider: CharacterEntity = girls[0]!;
  const stage: Stage = {
    man, girls, guys: [], shots, opening: shots.wide, pov: povCamera(t, man, girls[0]!, BED_POV),
    posture: 'lying', rider, riderY: seatY - FACE_DEEPER,
    focus: FACE, after: { x: 0.9, z: 1.6, yaw: -90 }, afterActivity: 'bed_phone',
    // Her hips on his face and her shoulders (measured on the F41 seat: pelvis (-0.97, 1.04), clavicles at 1.49).
    bare: [{ at: [-0.97, 1.04, 2.57], facing: [1, 0, 0], shoulderY: 1.49 }],
    settle: (from) => settle(t.doc, rider, man, seatY - FACE_DEEPER, from, settled),
    swap: (g, at) => {
      if (g === rider) return;
      wait(rider, Math.max(0, girls.indexOf(rider) - 1), at);
      onFace(g, at);
      aimPov(t, stage.pov, g);
      rider = g;
      stage.rider = g;
    },
  };
  return stage;
}

/**
 * South of her, north of her, or above and behind her (west); her face head-and-shoulders from in front. W4: re-aimed
 * for the F41 seat (her eyes at about (-0.65, 1.72), her clavicles at 1.49, her hips (-0.97, 1.04), his face under them
 * at (-1.06, 0.9): measured): the side profiles higher and further back (over her feet beside his head), the side
 * shots with her head in the frame, her face above her shoulders (a 60 mm lens on her eyes).
 */
function faceSitCameras(t: StageInput['t']): ShotSet {
  const cam = (n: string, eye: Vec3, target: Vec3, mm: number): CameraEntity => cam16(t, n, eye, target, mm);
  return {
    wide: cam('The bed · wide, from the south', [-0.55, 1.75, 4.95], [-0.5, 0.7, 2.7], 20),
    profileR: cam('His side profile', [-1.0, 1.2, 3.62], [-1.0, 0.98, 2.57], 40),
    profileL: cam('His side profile, north', [-1.0, 1.18, 1.55], [-1.0, 0.96, 2.57], 40),
    profileTight: cam('His side profile, tight', [-1.0, 1.1, 1.85], [-1.0, 0.93, 2.57], 45),
    face: cam('His face, from behind her', [-1.38, 1.55, 2.95], [-1.0, 0.85, 2.57], 30),
    front: cam('Her, from the side', [-0.82, 1.42, 4.05], [-0.85, 1.3, 2.57], 30),
    herFace: cam('Her face', [0.25, 1.58, 2.7], [-0.68, 1.64, 2.57], 58),
    feet: cam('His legs', [-0.6, 0.95, 4.25], [0.2, 0.6, 2.57], 32),
    twoShot: cam('Side on', [-0.35, 1.32, 4.75], [-0.55, 1.02, 2.6], 26),
    overShoulder: cam('Over her shoulder', [-1.32, 1.62, 2.72], [-0.55, 0.7, 2.57], 26),
    top: cam('From above', [-1.15, 2.35, 2.62], [-0.6, 0.7, 2.57], 24),
  };
}

export function dutchOvenStage(o: StageInput): Stage {
  const t = o.t;
  const man = makeHim(t, o.him, o.dress, 'session');
  const girls = o.girls.map((g) => makeGirl(t, g, o.dress, 'session'));
  // W4: up to her neck (at 0.95 its hem crossed her chest: with Bare her front showed above it in her face's shot).
  const blanket = t.blanket('Bed', 1.05);
  blanket.leak = 0.35;
  blanket.cutawaySide = 'r';
  t.keys(blanket.id, 'blanket.cutaway', [[0, 0]]);
  const her = girls[0]!;
  const hers = t.seatOn('Bed', 'lie_right', 'clip.lie_side');
  const his = t.seatOn('Bed', 'lie_left', 'clip.lay_front', PRONE);
  // Her hand tucked in front of her (side_sleep's rests on the hip his face is on: it went through his nose).
  for (const [c, a, clip, at] of [[her, hers, 'clip.dutch_side', [-0.65, 0, 4.2]], [man, his, 'clip.prone_head_rest', [0.3, 0, 1.9]]] as const) {
    c.attachment = structuredClone(a);
    c.pose.clipId = a.clipId;
    t.attachAt(c, 0, a, pose([...at], 180));
    t.block(c, 'base', clip, 0, o.duration, { loop: true, blendIn: 0, blendOut: 0 });
  }
  // The others wait by the bed (one girl under the duvet at a time).
  girls.slice(1).forEach((g, i) => {
    const spot: Vec3 = [0.9 + i * 0.6, 0, 4.3];
    g.attachment = null;
    g.transform.position = [...spot];
    g.transform.rotationDeg = [0, -150, 0];
    g.pose.clipId = 'clip.idle_breathing';
  });
  t.expression(man, 'expr_eyes_closed', 0.3, 2.4, 0.7);
  t.expression(her, 'expr_smirk', 0.6, 2.0, 0.8);
  const cam = (n: string, eye: Vec3, target: Vec3, mm: number): CameraEntity => cam16(t, n, eye, target, mm);
  // A lens under the cloth, close to his hair: a near plane of 3 cm (the lean runtime's own).
  const inside = (l: { name: string; eye: Vec3; target: Vec3; mm: number }): CameraEntity => {
    const c = cam(l.name, l.eye, l.target, l.mm);
    c.near = 0.03;
    return c;
  };
  const shots: ShotSet = {
    // North of the desk chair (from beyond it the chair's back filled a corner of the frame; W4: from the room's north-east
    // corner, the chair just out of the frame's left edge).
    wide: cam('Under the covers', [1.9, 1.95, 1.75], [-0.45, 0.62, 3.1], 22),
    herFace: cam('Her face', [-0.55, 1.0, 4.45], HER_SIDE_FACE, 40),
    // Under it (DUVET_LENSES): his face, the two of them. Outside: the wide, her face, the hem, the cloth's puff (the two
    // shot and the one from above showed only cloth, so a deadly one could play without him on screen).
    face: inside(DUVET_LENSES.face),
    profileL: inside(DUVET_LENSES.legs),
    profileTight: inside(DUVET_LENSES.tight),
    feet: cam('The hip bump', [0.55, 1.15, 1.85], HIP, 32),
    front: cam('The hem', [0.1, 0.95, 4.35], [-0.37, 0.62, 3.8], 30),
    twoShot: inside(DUVET_LENSES.two),
  };
  return {
    // His eyes, under the duvet: his cheek on her hip, up along her side to her head, the duvet over them (E3B: his body is
    // not drawn in his own view on the lean runtime; the lens stood over the duvet).
    man, girls, guys: [], shots, opening: shots.wide, pov: povCamera(t, man, her, { eyes: HIP, offset: [0.05, 0.03, 0.05], bone: 'head', mm: 13 }),
    posture: 'lying', rider: null, riderY: 0,
    focus: HIP, after: { x: 0.9, z: 1.6, yaw: -90 }, afterActivity: 'bed_phone',
    // Lying on his front with his cheek on her hip (the reactions' lying moves are for a man on his back): his face,
    // a sniff, his voice, as the film writes them. He sniffs first.
    react: (b, event, answer) => {
      const at = b.t + LongFilm.reach(b) - 0.6;
      t.expression(man, 'expr_sniff', at, 1.1, 0.9);
      t.smellBody(man, 'sniff', at, event, { family: 'lie_front', scale: 0.8, length: 2.2 });
      t.voice(man, 'sniff', at + 0.3, 0.6);
      const after = at + 1.2;
      if (answer === 'enjoy') {
        t.expression(man, 'expr_relief', after, 2.0, 0.8);
        t.voice(man, 'mmm', after + 0.3, 0.6);
      } else if (answer === 'gag' || answer === 'protest' || answer === 'tapout') {
        t.expression(man, 'expr_stink_shut', after, answer === 'tapout' ? 3.4 : 2.6, 0.95);
        t.smellBody(man, 'notice', after, event, { family: 'lie_front', scale: 1.0, length: 2.2 });
        t.voice(man, answer === 'protest' ? 'disgust' : 'cough', after + 0.5, 0.6);
      } else if (answer === 'none') t.expression(man, 'expr_eyes_closed', after, 1.6, 0.6);
    },
  };
}
