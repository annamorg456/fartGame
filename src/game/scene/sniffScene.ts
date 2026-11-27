// The Sniff cut scene (docs/GAME_PLAN.md §4.1, the user's addition): she just farted; the camera moves, he walks over,
// kneels behind her (at the stove or the fridge) or sits beside her and leans in (on the couch), sniffs first, reacts
// (by his meter: a pleased "mmm" when he can take more, a cough near his limit), she looks back with a smirk, he gets
// up. A short document built with the film kit like a film (walks, attach keys, cuts, a push-in), played through the
// scene-camera view; free roam picks up where it ends. Free roam's dress (never Bare here).
import type { CameraEntity, CharacterEntity, SceneDoc, Vec3 } from '../../document/types.ts';
import { pose } from '../../../tools/boxFilmBuilder.ts';
import { floorKneel } from '../../../tools/partyFilm/attach.ts';
import type { LongFilm } from '../../../tools/longFilms/kit.ts';
import { rand } from '../core/random.ts';
import type { ActivityId } from '../core/schedule.ts';
import type { DressLevel, HisLook } from '../core/types.ts';
import { COOK_CLIP, STAGING } from '../data/activities.ts';
import { HIM_ID, SOPHIE_ID } from '../data/cast.ts';
import { silentCloud } from '../session/fartWriter.ts';
import { makeHim, makeSophie } from './cast.ts';
import { gameFilm, type LightingPreset, roamFurniture } from './house.ts';

export interface SniffInput {
  him: HisLook;
  dress: DressLevel;
  preset: LightingPreset;
  activity: ActivityId;
  /** Where he stands when he presses Sniff, and his facing (degrees). */
  himAt: { x: number; z: number; yaw: number };
  /** True: he likes it (an "mmm"); false: near his limit (a cough). */
  enjoy: boolean;
  seed: number;
  hasCookClip: boolean;
}

export interface SniffScene {
  doc: SceneDoc;
  duration: number;
  opening: CameraEntity;
  /** Where he stands at the end (free roam carries on from here). */
  endAt: { x: number; z: number; yaw: number };
}

const DEG = Math.PI / 180;
const r3 = (v: number): number => Math.round(v * 1000) / 1000;
const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [r3(a[0] + b[0] * k), r3(a[1] + b[1] * k), r3(a[2] + b[2] * k)];
const up = (a: Vec3, y: number): Vec3 => [a[0], y, a[2]];

function fixId(doc: SceneDoc, e: CharacterEntity, id: string): void {
  delete doc.entities[e.id];
  doc.order = doc.order.map((x) => (x === e.id ? id : x));
  e.id = id;
  doc.entities[id] = e;
}

/** His walk in: from where he stands, at most 2.4 m (a longer way starts nearer, under the opening cut). */
function walkStart(from: Vec3, to: Vec3): Vec3 {
  const d = Math.hypot(to[0] - from[0], to[2] - from[2]);
  if (d <= 2.4) return from;
  const k = 2.4 / d;
  return [r3(to[0] + (from[0] - to[0]) * k), 0, r3(to[2] + (from[2] - to[2]) * k)];
}

export function buildSniffScene(o: SniffInput): SniffScene {
  const t = gameFilm('Pass Out · sniff', o.preset, 30);
  roamFurniture(t);
  const man = makeHim(t, o.him, o.dress, 'roam');
  const her = makeSophie(t, o.dress, 'roam');
  fixId(t.doc, man, HIM_ID);
  fixId(t.doc, her, SOPHIE_ID);
  const s = STAGING[o.activity];
  const r = rand(o.seed);
  const cam = (name: string, eye: Vec3, target: Vec3, mm: number): CameraEntity => {
    const c = t.shotCamera(name, eye, target, mm);
    c.aspect = '16:9';
    return c;
  };
  // The cloud she left still hangs at her hips (no sound: the fart was heard in free roam).
  silentCloud(t.doc, her.id, 0.05, r);
  const scene = s.seat ? couch(t, man, her, o, cam) : standing(t, man, her, o, cam);
  t.doc.timeline.duration = scene.duration;
  return { doc: t.doc, ...scene };
}

type Cam = (name: string, eye: Vec3, target: Vec3, mm: number) => CameraEntity;

/** At the stove or the fridge: she stands with her back to the room; he kneels behind her. */
function standing(t: LongFilm, man: CharacterEntity, her: CharacterEntity, o: SniffInput, cam: Cam): Omit<SniffScene, 'doc'> {
  const s = STAGING[o.activity];
  const herAt = s.stand.at;
  const yaw = s.stand.yaw * DEG;
  const f: Vec3 = [Math.sin(yaw), 0, Math.cos(yaw)];
  const right: Vec3 = [-Math.cos(yaw), 0, Math.sin(yaw)];
  const back: Vec3 = [-f[0], 0, -f[2]];
  her.transform.position = [...herAt];
  her.transform.rotationDeg = [0, s.stand.yaw, 0];
  her.pose.clipId = s.clip;
  if (o.activity === 'cook' && o.hasCookClip) her.pose.layers = { ...her.pose.layers, upper: { clipId: COOK_CLIP, weight: 1, speed: 1, offset: 0, loop: true } };
  const kneelAt = add(herAt, back, 0.6);
  const approach = add(herAt, back, 0.95);
  const from = walkStart([o.himAt.x, 0, o.himAt.z], approach);
  const walkEnd = t.walkPath(man, [from, approach], 0.5, { clipId: 'clip.walk_happy', clipSpeed: 0.85, speed: 1.42, faceAfter: s.stand.yaw });
  const kneel = Math.round((walkEnd + 0.45) * 100) / 100;
  t.attachAt(man, kneel, floorKneel(kneelAt, f, 'clip.kneel'), pose(approach, s.stand.yaw), 'clip.kneel');
  const sniff = kneel + 1.2;
  // Her look back gets its own beat (about 1.3 s on screen) before his reaction.
  const react = sniff + 2.4;
  const getUp = react + 2.0;
  t.attachAt(man, getUp, null, pose(approach, s.stand.yaw), 'clip.idle_breathing');
  t.lookAt(man, up(herAt, 0.95));
  sniffAndReact(t, man, sniff, react, o.enjoy, 'kneel');
  // She looks back over her right shoulder at him with a smirk: a turn of her body toward the room (the cameras'
  // side) and the look-at for her head, then back to what she was doing.
  t.lookAt(her, man);
  // 85°: with him straight behind her, a smaller turn left him outside the look-at's range and her head stayed put.
  const turned = s.stand.yaw - 85;
  t.turn(her, sniff + 0.4, sniff + 1.1, s.stand.yaw, turned);
  t.turn(her, react + 1.2, react + 2.0, turned, s.stand.yaw);
  t.expression(her, 'expr_smirk', sniff + 0.9, 3.0, 0.95);
  // The cameras: the room side is her right.
  const mid: Vec3 = [(herAt[0] + approach[0]) / 2, 0, (herAt[2] + approach[2]) / 2];
  const opening = cam('Sniff · the two of them', up(add(add(mid, right, 2.3), back, 0.9), 1.55), up(add(mid, back, 0.4), 0.95), 24);
  const hips = cam('Sniff · her hips', up(add(add(herAt, right, 0.95), back, 0.55), 1.0), up(herAt, 0.92), 35);
  const face = cam('Sniff · his face', up(add(add(kneelAt, right, 0.85), f, 0.25), 1.12), up(kneelAt, 1.1), 40);
  const look = cam('Sniff · she looks back', up(add(add(herAt, back, 1.25), right, 0.75), 1.5), up(add(herAt, right, 0.05), 1.42), 40);
  const wide = cam('Sniff · after', up(add(add(mid, right, 2.6), back, 1.4), 1.6), up(mid, 1.0), 22);
  t.cuts([
    { camera: opening, at: 0 },
    { camera: hips, at: kneel - 0.05 },
    { camera: face, at: sniff - 0.25 },
    { camera: look, at: sniff + 1.0 },
    { camera: face, at: react - 0.15 },
    // The wide before he rises: off the floor the kit blends a kneel to standing over the last 0.45 s before the key.
    { camera: wide, at: getUp - 0.5 },
  ]);
  t.move(hips, 'pushIn', kneel, { duration: 1.1, intensity: 0.5 });
  return { duration: getUp + 1.6, opening, endAt: { x: approach[0], z: approach[2], yaw: s.stand.yaw } };
}

/** On the couch: she sits; he sits down on the next seat and leans in to sniff. */
function couch(t: LongFilm, man: CharacterEntity, her: CharacterEntity, o: SniffInput, cam: Cam): Omit<SniffScene, 'doc'> {
  const s = STAGING[o.activity];
  const seatName = s.seat!.anchor;
  t.seat(her, s.seat!.piece, seatName, 'clip.sit_couch');
  if (s.upper) her.pose.layers = { ...her.pose.layers, upper: { clipId: s.upper, weight: 1, speed: 1, offset: 0, loop: true } };
  if (s.handProp) her.pose.handProp = s.handProp;
  const next = seatName === 'seat_left' ? 'seat_middle' : 'seat_left';
  const seatX = { seat_left: -4.713, seat_middle: -5.3, seat_right: -5.887 } as const;
  const herX = seatX[seatName as keyof typeof seatX];
  const hisX = seatX[next as keyof typeof seatX];
  const approach: Vec3 = [hisX, 0, 2.45];
  const from = walkStart([o.himAt.x, 0, o.himAt.z], approach);
  const walkEnd = t.walkPath(man, [from, approach], 0.5, { clipId: 'clip.walk_happy', clipSpeed: 0.85, speed: 1.42, faceAfter: 0 });
  const sit = Math.round((walkEnd + 0.45) * 100) / 100;
  t.attachAt(man, sit, t.seatOn('Couch', next, 'clip.sit_couch'), pose(approach, 0), 'clip.sit_couch');
  const sniff = sit + 1.6;
  const react = sniff + 2.4;
  // The stand-up clip (1.03 s) plays before the key to free: 2.6 s leaves his answer 1.6 s seated on screen.
  const getUp = react + 2.6;
  t.attachAt(man, getUp, null, pose(approach, 0), 'clip.idle_breathing');
  const herHip: Vec3 = [herX, 0.55, 1.62];
  t.lookAt(man, herHip);
  // He leans in toward her (the sniff body), she looks at him. `dir`: the way from him to her along the couch.
  const dir = herX > hisX ? 1 : -1;
  sniffAndReact(t, man, sniff, react, o.enjoy, 'sit');
  t.lookAt(her, man);
  t.expression(her, 'expr_smirk', sniff + 0.9, 3.0, 0.95);
  const mid: Vec3 = [(herX + hisX) / 2, 0, 1.75];
  const opening = cam('Sniff · the couch', [mid[0] + 0.4, 1.5, 4.3], [mid[0], 0.8, 1.9], 24);
  const two = cam('Sniff · side by side', [mid[0], 0.95, 3.0], [mid[0], 0.75, 1.65], 30);
  // His face as he leans over to her: from beyond her, low, looking back at him.
  const face = cam('Sniff · his face', [herX + dir * 0.5, 0.9, 2.5], [hisX + dir * 0.2, 0.82, 1.75], 38);
  const herFace = cam('Sniff · her smirk', [hisX - dir * 0.2, 1.05, 2.7], [herX, 0.98, 1.72], 45);
  // His answer sitting up again (his head higher than in the lean): from beyond her, at his face's height.
  const answer = cam('Sniff · his answer', [herX + dir * 0.35, 1.12, 2.6], [hisX, 1.06, 1.72], 40);
  const wide = cam('Sniff · after', [mid[0] - 0.6, 1.6, 4.4], [mid[0], 0.9, 2.0], 22);
  t.cuts([
    { camera: opening, at: 0 },
    { camera: two, at: sit - 0.05 },
    { camera: face, at: sniff - 0.25 },
    { camera: herFace, at: sniff + 1.0 },
    { camera: answer, at: react - 0.15 },
    // The wide just before the stand-up clip starts (1.03 s before the key).
    { camera: wide, at: getUp - 1.1 },
  ]);
  return { duration: getUp + 1.6, opening, endAt: { x: approach[0], z: approach[2], yaw: 0 } };
}

/** He sniffs first (the face, the sound, a sniff body), then reacts by his meter. */
function sniffAndReact(t: LongFilm, man: CharacterEntity, sniff: number, react: number, enjoy: boolean, family: 'kneel' | 'sit'): void {
  t.expression(man, 'expr_sniff', sniff, 1.6, 0.9);
  t.voice(man, 'sniff', sniff + 0.25, 0.8);
  const event = t.doc.timeline.tracks[SOPHIE_ID]?.events?.[0];
  if (event) t.smellBody(man, 'sniff', sniff, event, { family, scale: 1.1, length: 1.8 });
  if (enjoy) {
    t.expression(man, 'expr_relief', react, 1.8, 0.8);
    t.voice(man, 'mmm', react + 0.2, 0.7);
  } else {
    t.expression(man, 'expr_disgusted', react, 1.9, 0.85);
    t.voice(man, 'cough', react + 0.3, 0.6);
  }
}
