// The standing stagings of the Sniff cut scene (stove, fridge, sink, mirror, window, laundry; docs/GAME_PLAN.md §4.1):
// she stands with her back to the room; he walks over, kneels behind her, sniffs first, she looks back over her
// shoulder with a smirk (a turn toward the cameras' side, so her head comes round), his answer, he gets up in the wide.
// The shots are the same kinds everywhere (the opening two-shot, her hips, his face, her look back, the wide after) but
// each staging moves its own way: a push-in on her hips at the stove, a sideways track past them at the fridge, a truck along the
// counter at the sink, a crane down at the mirror, a pull-out at the window, a tilt down over the bed for the laundry.
import type { CameraEntity, CharacterEntity, Vec3 } from '../../document/types.ts';
import type { CameraMoveKind } from '../../cameras/moves.ts';
import { pose } from '../../../tools/boxFilmBuilder.ts';
import { floorKneel } from '../../../tools/partyFilm/attach.ts';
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
 * How far behind her stand point his knees go (m), on all fours with his face at her hips (as behind her stool at
 * dinner). The user, 2026-11-29: "the guy is way too far from her hips. he needs to be very close like the movies":
 * kneeling upright 0.6 m behind her his nose stayed 38 to 44 cm from her and above her hips (tools/sniffProbe.ts).
 */
const KNEEL_BACK = 0.13;
/** Where his walk in ends, behind her stand point (m): one step before he gets down. */
const APPROACH_BACK = 0.7;
/** Where his face is at the sniff, behind her stand point (m), and the height he looks at (her hips, pushed back). */
const FACE_BACK = 0.2;
const HIPS_Y = 1.5;
/** His pose at her hips: kneeling upright, leaning his face right into her hips for the sniff (SNIFF_LEAN). */
const HIS_CLIP = 'clip.kneel_sniff';
/** The sniff's lean in (the smell body's scale, 1.5 at most): on all fours his nose was at her thighs, upright above her hips. */
const SNIFF_LEAN = 1.0;
/** Her glance back over her shoulder after his answer (degrees: a small turn, not round to face him). */
const GLANCE = 35;
export const isStanding = (s: SniffStaging): boolean => STANDING.includes(s);

/** She stands with her back to the room; he kneels behind her. */
export function standing(t: LongFilm, man: CharacterEntity, her: CharacterEntity, o: SniffInput, cam: Cam): StageResult {
  const s = o.spot;
  const herAt = s.stand.at;
  // His side of her: straight behind, or turned round her where furniture is behind her (the world's angle); the
  // shots are laid out in that frame (his facing f, the way back from her, the room side right).
  // Got up from a seat: she faces the seat, her back to the room (he kneels behind her, in the room).
  const herYaw = o.stoodUp && s.seat ? s.stand.yaw + 180 : s.stand.yaw;
  const { f, right: herRight, back } = frame(herYaw - (o.angle ?? 0));
  // The cameras stand on the room's side of the two of them (the world tells which is open).
  const side = o.side ?? 1;
  const right: Vec3 = [herRight[0] * side, 0, herRight[2] * side];
  const hisYaw = herYaw - (o.angle ?? 0);
  her.transform.position = [...herAt];
  her.transform.rotationDeg = [0, herYaw, 0];
  her.pose.clipId = s.seat ? 'clip.stand_hips_back' : s.clip;
  if (!o.stoodUp) dressActivity(her, o);
  // The built body kneels taller and deeper: 2 cm closer keeps his nose at her as the others (tools/sniffProbe.ts).
  const kneelBack = (o.angle ? KNEEL_BACK - 0.04 : KNEEL_BACK) - (o.him.body === 'built' ? 0.02 : 0);
  const kneelAt = add(herAt, back, kneelBack);
  const approach = add(herAt, back, APPROACH_BACK);
  const from = walkStart([o.himAt.x, 0, o.himAt.z], approach);
  const walkEnd = t.walkPath(man, [from, approach], 0.5, { clipId: 'clip.walk_happy', clipSpeed: 0.85, speed: 1.42, faceAfter: hisYaw });
  const kneel = Math.round((walkEnd + 0.45) * 100) / 100;
  t.attachAt(man, kneel, floorKneel(kneelAt, f, HIS_CLIP), pose(approach, hisYaw), HIS_CLIP);
  const sniff = kneel + 1.2;
  // Her look back gets its own beat (about 1.3 s on screen) before his reaction.
  const react = sniff + 2.4;
  const getUp = react + 2.0;
  t.attachAt(man, getUp, null, pose(approach, hisYaw), 'clip.idle_breathing');
  const faceAt = add(herAt, back, FACE_BACK);
  t.lookAt(man, up(add(herAt, back, 0.12), HIPS_Y));
  // She invites him in (the user: "she bends a little to invite him closer, especially while cooking, or checking the
  // fridge"): her hips go back as he kneels, held through his sniff and answer, then she straightens. A very light quick
  // wiggle runs on the bent pose (clip.stand_hips_back_shake; the user: "she has to do a VERY LIGHT shake").
  t.block(her, 'base', 'clip.stand_hips_back_shake', Math.max(0, kneel - 0.5), getUp - kneel + 0.3, { loop: true, blendIn: 0.6, blendOut: 0.6 });
  sniffAndReact(t, man, sniff, react, o.enjoy, 'kneel', SNIFF_LEAN);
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
    hips: cam(`Sniff · ${s.sniff} · her hips`, up(add(add(herAt, right, 1.55), back, 0.85), 1.1), up(add(herAt, back, 0.2), 0.9), 28),
    face: cam(`Sniff · ${s.sniff} · his face`, up(add(add(faceAt, right, 1.3), back, 0.45), 1.05), up(add(faceAt, back, 0.1), 0.86), 30),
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
