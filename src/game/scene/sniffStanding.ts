// The standing stagings of the Sniff cut scene (stove, fridge, sink, mirror, window, laundry; docs/GAME_PLAN.md §4.1):
// she stands with her back to the room; he walks over, sits down on the floor behind her, sniffs first, she looks back over her
// shoulder with a smirk (a turn toward the cameras' side, so her head comes round), his answer, he gets up in the wide.
// The shots are the same kinds everywhere (the opening two-shot, her hips, his face, her look back, the wide after) but
// each staging moves its own way: a push-in on her hips at the stove, a sideways track past them at the fridge, a truck along the
// counter at the sink, a crane down at the mirror, a pull-out at the window, a tilt down over the bed for the laundry.
import type { CameraEntity, CharacterEntity, Vec3 } from '../../document/types.ts';
import type { CameraMoveKind } from '../../cameras/moves.ts';
import { pose } from '../../../tools/boxFilmBuilder.ts';
import { floorSit } from '../../../tools/partyFilm/attach.ts';
import type { LongFilm } from '../../../tools/longFilms/kit.ts';
import type { SniffStaging } from '../core/contracts.ts';
import { add, type Cam, dressActivity, frame, type SniffInput, sniffAndReact, type StageResult, up, walkStart } from './sniffKit.ts';

interface Move {
  /** Which shot moves. */
  on: 'opening' | 'hips' | 'face' | 'look' | 'wide';
  kind: CameraMoveKind;
  duration: number;
  intensity: number;
  direction?: 1 | -1;
}

/** Each standing staging's camera moves (and how far off the opening and the wide stand). */
const MOVES: Readonly<Record<string, readonly Move[]>> = {
  stove: [{ on: 'hips', kind: 'pushIn', duration: 1.1, intensity: 0.5 }],
  fridge: [{ on: 'hips', kind: 'truck', duration: 1.6, intensity: 0.45, direction: -1 }, { on: 'opening', kind: 'dolly', duration: 1.6, intensity: 0.35 }],
  sink: [{ on: 'hips', kind: 'truck', duration: 1.4, intensity: 0.5 }, { on: 'wide', kind: 'pullOut', duration: 1.5, intensity: 0.3 }],
  mirror: [{ on: 'opening', kind: 'pedestal', duration: 1.8, intensity: 0.5, direction: -1 }, { on: 'face', kind: 'pushIn', duration: 1.2, intensity: 0.35 }],
  window: [{ on: 'wide', kind: 'pullOut', duration: 1.8, intensity: 0.5 }, { on: 'hips', kind: 'pan', duration: 1.3, intensity: 0.3 }],
  laundry: [{ on: 'opening', kind: 'tilt', duration: 1.6, intensity: 0.4, direction: -1 }, { on: 'look', kind: 'pushIn', duration: 1.1, intensity: 0.3 }],
};

const STANDING: readonly SniffStaging[] = ['stove', 'fridge', 'sink', 'mirror', 'window', 'laundry'];

/**
 * His sniff, remade from scratch (the user, 2026-11-29: "the neck is wrong and unnatural, remake it from scratch").
 * Kneeling, his eyes are 1.1 to 1.25 m up and her bent-over bottom about 0.85 m: to bring his face down he bowed, then
 * craned his neck back to face her. Sitting on the floor his eyes are about 0.8 m up, at her bottom with the neck
 * straight (as the approved film pose, his face upright looking into her). So he sits down cross-legged behind her,
 * leans in a little from the waist (SNIFF_LEAN, the smell body's upright lean: mostly the spine) and looks into her
 * bottom (LOOK_Y, a touch above his eyes: the nose a little up). Set from profile stills (tools/sniffSide.mjs).
 */
const SIT_BACK = 0.46;
const SIT_CLIP = 'clip.sit_cross_legged';
const LOOK_Y = 0.76;
const SNIFF_LEAN = 0.6;
/** Where his walk in ends, behind her stand point (m): a step from where he sits down. */
const APPROACH_BACK = 0.6;
/** Where his face is at the sniff, behind her stand point (m: the face camera's mark), and its height (m). */
const FACE_BACK = 0.2;
const FACE_Y = 0.72;
/** Her glance back over her shoulder after his answer (degrees: a small turn, not round to face him). */
const GLANCE = 35;
export const isStanding = (s: SniffStaging): boolean => STANDING.includes(s);

/** She stands with her back to the room; he sits down on the floor behind her. */
export function standing(t: LongFilm, man: CharacterEntity, her: CharacterEntity, o: SniffInput, cam: Cam): StageResult {
  const s = o.spot;
  // Got up from a seat: she faces the seat, her back to the room (he kneels behind her, in the room).
  const herYaw = o.stoodUp && s.seat ? s.stand.yaw + 180 : s.stand.yaw;
  const herAt = o.aside ? add(s.stand.at, frame(herYaw).right, o.aside) : s.stand.at;
  // His side of her: straight behind, or turned round her where furniture is behind her (the world's angle); the
  // shots are laid out in that frame (his facing f, the way back from her, the room side right).
  const { f, right: herRight, back } = frame(herYaw - (o.angle ?? 0));
  // The cameras stand on the room's side of the two of them (the world tells which is open).
  const side = o.side ?? 1;
  const right: Vec3 = [herRight[0] * side, 0, herRight[2] * side];
  const hisYaw = herYaw - (o.angle ?? 0);
  her.transform.position = [...herAt];
  her.transform.rotationDeg = [0, herYaw, 0];
  her.pose.clipId = s.seat ? 'clip.stand_hips_back' : s.clip;
  if (!o.stoodUp) dressActivity(her, o);
  const sitAt = add(herAt, back, o.angle ? SIT_BACK - 0.04 : SIT_BACK);
  const approach = add(herAt, back, APPROACH_BACK);
  const from = walkStart([o.himAt.x, 0, o.himAt.z], approach);
  const walkEnd = t.walkPath(man, [from, approach], 0.5, { clipId: 'clip.walk_happy', clipSpeed: 0.85, speed: 1.42, faceAfter: hisYaw });
  const kneel = Math.round((walkEnd + 0.45) * 100) / 100;
  t.attachAt(man, kneel, floorSit(sitAt, f, SIT_CLIP), pose(approach, hisYaw), SIT_CLIP);
  const sniff = kneel + 1.2;
  // Her look back gets its own beat (about 1.3 s on screen) before his reaction.
  const react = sniff + 2.4;
  const getUp = react + 2.0;
  t.attachAt(man, getUp, null, pose(approach, hisYaw), 'clip.idle_breathing');
  const faceAt = add(herAt, back, FACE_BACK);
  t.lookAt(man, up(add(herAt, back, 0.12), LOOK_Y));
  // She invites him in (the user: "she bends a little to invite him closer, especially while cooking, or checking the
  // fridge"): her hips go back as he sits down, held through his sniff and answer, then she straightens. A very light quick
  // wiggle runs on the bent pose (clip.stand_hips_back_shake; the user: "she has to do a VERY LIGHT shake").
  t.block(her, 'base', 'clip.stand_hips_back_shake', Math.max(0, kneel - 0.5), getUp - kneel + 0.3, { loop: true, blendIn: 0.6, blendOut: 0.6 });
  sniffAndReact(t, man, sniff, react, o.enjoy, 'sit', SNIFF_LEAN);
  // She keeps still while he sniffs (the user: "right as he tries to sniff, she turns around ... thats wrong"); once he
  // has answered she glances back over her shoulder on the cameras' side (a small turn and the head's look-at) with a
  // smirk, and faces her way again as he gets up.
  t.lookAt(her, man);
  const turned = herYaw - GLANCE * side;
  t.turn(her, react + 0.4, react + 1.0, herYaw, turned);
  t.turn(her, getUp - 0.2, getUp + 0.6, turned, herYaw);
  t.expression(her, 'expr_smirk', react + 0.5, 2.6, 0.9);
  const mid: Vec3 = [(herAt[0] + approach[0]) / 2, 0, (herAt[2] + approach[2]) / 2];
  const shots: Record<Move['on'], CameraEntity> = {
    opening: cam(`Sniff · ${s.sniff} · the two of them`, up(add(add(mid, right, 2.2), back, 0.9), 1.55), up(add(mid, back, 0.4), 0.95), 24),
    hips: cam(`Sniff · ${s.sniff} · her hips`, up(add(add(herAt, right, 1.55), back, 0.85), 1.22), up(add(herAt, back, 0.2), 0.74), 28),
    face: cam(`Sniff · ${s.sniff} · his face`, up(add(add(faceAt, right, 1.3), back, 0.45), FACE_Y + 0.12), up(add(faceAt, back, 0.1), FACE_Y), 30),
    look: cam(`Sniff · ${s.sniff} · she looks back`, up(add(add(herAt, back, 1.5), right, 1.1), 1.5), up(add(herAt, right, 0.05), 1.3), 32),
    wide: cam(`Sniff · ${s.sniff} · after`, up(add(add(mid, right, 2.5), back, 1.4), 1.6), up(mid, 1.0), 22),
  };
  t.cuts([
    { camera: shots.opening, at: 0 },
    { camera: shots.hips, at: kneel - 0.05 },
    { camera: shots.face, at: sniff - 0.25 },
    { camera: shots.look, at: react + 0.5 },
    // The wide before he rises: off the floor the kit blends a kneel to standing over the last 0.45 s before the key.
    { camera: shots.wide, at: getUp - 0.5 },
  ]);
  const starts: Record<Move['on'], number> = { opening: 0.1, hips: kneel, face: sniff - 0.2, look: react + 0.5, wide: getUp - 0.45 };
  for (const m of MOVES[s.sniff] ?? MOVES.stove!) {
    t.move(shots[m.on], m.kind, starts[m.on], { duration: m.duration, intensity: m.intensity, ...(m.direction ? { direction: m.direction } : {}) });
  }
  return { duration: getUp + 1.6, opening: shots.opening, endAt: { x: approach[0], z: approach[2], yaw: hisYaw }, sniffAt: sniff };
}
