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
export const isStanding = (s: SniffStaging): boolean => STANDING.includes(s);

/** She stands with her back to the room; he kneels behind her. */
export function standing(t: LongFilm, man: CharacterEntity, her: CharacterEntity, o: SniffInput, cam: Cam): StageResult {
  const s = o.spot;
  const herAt = s.stand.at;
  // His side of her: straight behind, or turned round her where furniture is behind her (the world's angle); the
  // shots are laid out in that frame (his facing f, the way back from her, the room side right).
  const { f, right: herRight, back } = frame(s.stand.yaw - (o.angle ?? 0));
  // The cameras stand on the room's side of the two of them (the world tells which is open).
  const side = o.side ?? 1;
  const right: Vec3 = [herRight[0] * side, 0, herRight[2] * side];
  const hisYaw = s.stand.yaw - (o.angle ?? 0);
  her.transform.position = [...herAt];
  her.transform.rotationDeg = [0, s.stand.yaw, 0];
  her.pose.clipId = s.seat ? 'clip.stand_relaxed' : s.clip;
  dressActivity(her, o);
  const kneelAt = add(herAt, back, o.angle ? 0.55 : 0.6);
  const approach = add(herAt, back, 0.95);
  const from = walkStart([o.himAt.x, 0, o.himAt.z], approach);
  const walkEnd = t.walkPath(man, [from, approach], 0.5, { clipId: 'clip.walk_happy', clipSpeed: 0.85, speed: 1.42, faceAfter: hisYaw });
  const kneel = Math.round((walkEnd + 0.45) * 100) / 100;
  t.attachAt(man, kneel, floorKneel(kneelAt, f, 'clip.kneel'), pose(approach, hisYaw), 'clip.kneel');
  const sniff = kneel + 1.2;
  // Her look back gets its own beat (about 1.3 s on screen) before his reaction.
  const react = sniff + 2.4;
  const getUp = react + 2.0;
  t.attachAt(man, getUp, null, pose(approach, hisYaw), 'clip.idle_breathing');
  t.lookAt(man, up(herAt, 0.95));
  sniffAndReact(t, man, sniff, react, o.enjoy, 'kneel');
  // She looks back over her shoulder on the cameras' side: a body turn and the head's look-at, then back to it.
  // 85°: with him straight behind her, a smaller turn left him outside the look-at's range and her head stayed put.
  t.lookAt(her, man);
  const turned = s.stand.yaw - 85 * side;
  t.turn(her, sniff + 0.4, sniff + 1.1, s.stand.yaw, turned);
  t.turn(her, react + 1.2, react + 2.0, turned, s.stand.yaw);
  t.expression(her, 'expr_smirk', sniff + 0.9, 3.0, 0.95);
  const mid: Vec3 = [(herAt[0] + approach[0]) / 2, 0, (herAt[2] + approach[2]) / 2];
  const shots: Record<Move['on'], CameraEntity> = {
    opening: cam(`Sniff · ${s.sniff} · the two of them`, up(add(add(mid, right, 2.2), back, 0.9), 1.55), up(add(mid, back, 0.4), 0.95), 24),
    hips: cam(`Sniff · ${s.sniff} · her hips`, up(add(add(herAt, right, 0.95), back, 0.55), 1.0), up(herAt, 0.92), 35),
    face: cam(`Sniff · ${s.sniff} · his face`, up(add(add(kneelAt, right, 0.85), f, 0.25), 1.12), up(kneelAt, 1.1), 40),
    look: cam(`Sniff · ${s.sniff} · she looks back`, up(add(add(herAt, back, 1.25), right, 0.75), 1.5), up(add(herAt, right, 0.05), 1.42), 40),
    wide: cam(`Sniff · ${s.sniff} · after`, up(add(add(mid, right, 2.5), back, 1.4), 1.6), up(mid, 1.0), 22),
  };
  t.cuts([
    { camera: shots.opening, at: 0 },
    { camera: shots.hips, at: kneel - 0.05 },
    { camera: shots.face, at: sniff - 0.25 },
    { camera: shots.look, at: sniff + 1.0 },
    { camera: shots.face, at: react - 0.15 },
    // The wide before he rises: off the floor the kit blends a kneel to standing over the last 0.45 s before the key.
    { camera: shots.wide, at: getUp - 0.5 },
  ]);
  const starts: Record<Move['on'], number> = { opening: 0.1, hips: kneel, face: sniff - 0.2, look: sniff + 1.0, wide: getUp - 0.45 };
  for (const m of MOVES[s.sniff] ?? MOVES.stove!) {
    t.move(shots[m.on], m.kind, starts[m.on], { duration: m.duration, intensity: m.intensity, ...(m.direction ? { direction: m.direction } : {}) });
  }
  return { duration: getUp + 1.6, opening: shots.opening, endAt: { x: approach[0], z: approach[2], yaw: hisYaw } };
}
