// The cut scene into all fours on the floor (the user, 2026-11-30: "make it also a cutscene, maybe if on the rug, then,
// he's half seated on the couch, if on the kitchen, he's half seated on the wall, the cutscene needs a small POV part
// too"), at the session's place (stages/floorFours.ts) and with its seat, baked as the session set's `intro` part
// (tools/gamePack/anims.ts) and played before an all-fours session and when the floor session goes on to all fours:
//   1. her head and shoulders, looking down at him with a smirk, while she says her line (the dialog box);
//   2. over her shoulder down at him, half sitting against the couch or the wall; then, as she has turned her back on him,
//      from his side of her: she smirks over her shoulder (the Bare rule: no lens in front of her);
//   3. his eyes (the game shows `pov` from `marks.pov`; the camera track has a side shot there): she is on all fours in
//      front of him and backs up into his face;
//   4. two seconds on that view; the session's setup follows from there.
// She goes down under the cut to his eyes: a walk back astride his legs would stand her feet in them.
import type { CameraEntity, CharacterEntity, SceneDoc, Vec3 } from '../../document/types.ts';
import { DEFAULT_POLISH } from '../../animation/polish/settings.ts';
import { pose } from '../../../tools/boxFilmBuilder.ts';
import { FRAME } from '../../../tools/partyFilm/builder.ts';
import type { FartGirlId } from '../core/contracts.ts';
import type { DressLevel, HisLook } from '../core/types.ts';
import type { Lens } from '../session/bareSafe.ts';
import { makeGirl, makeHim, parkOthers } from './cast.ts';
import { gameFilm, type LightingPreset } from './house.ts';
import { clearPlace, FOURS, foursAt, foursEyes, foursHer, foursLenses, foursPlace, foursYaw, reclineHim } from './stages/floorFours.ts';

export interface FoursIntroInput {
  him: HisLook;
  dress: DressLevel;
  preset: LightingPreset;
  girl?: FartGirlId;
  place?: string;
  seed: number;
}

export interface FoursIntroScene {
  doc: SceneDoc;
  duration: number;
  him: CharacterEntity;
  her: CharacterEntity;
  pov: CameraEntity;
  /** Scene seconds: her line shown from `line` to `lineEnd`, the camera on his eyes from `pov`, her at his face at `sit`. */
  marks: { line: number; lineEnd: number; pov: number; sit: number };
  /** Her line's pool (data/lines/positions.ts): against the couch or the wall. */
  line: string;
  lenses: Array<{ name: string; lens: Lens; herX: number; standing: boolean; facesHim: boolean }>;
}

const LINE_END = 2.6;
/** The cut to her back (the end of her turn is seen), and the cut to his eyes. */
const TURN = LINE_END + 1.5;
const TURNED = TURN + 0.6;
const POV = TURNED + 1.2;
/** How far in front of his face she starts (m), and how long she backs up. */
const BACK_FROM = 0.4;
const BACK_AT = POV + 0.35;
const BACK_FOR = 1.5;
const HOLD = 2.0;
/** How far off straight away from him she ends her turn (degrees): her head still reaches him over her shoulder. */
const SHOULDER = 100;
/** Where she stands, past his feet (pair-local x). */
const STAND_X = 1.0;

export function buildFoursIntroScene(o: FoursIntroInput): FoursIntroScene {
  const p = foursPlace(o.place);
  const t = gameFilm('Pass Out · all fours', o.preset, 20);
  clearPlace(t, p);
  const girl = o.girl ?? 'sophie';
  const man = makeHim(t, o.him, o.dress, 'session');
  const her = makeGirl(t, girl, o.dress, 'session');
  parkOthers(t, [girl], o.dress);
  const body = o.him.body;
  const duration = round2(BACK_AT + BACK_FOR + HOLD);
  const { recline } = reclineHim(t, p, man, body, 0, duration + 1);
  // 1. She stands past his feet, facing him.
  const yaw = foursYaw(p);
  const at = foursAt(p, [STAND_X, 0, 0.02]);
  her.polish = { ...DEFAULT_POLISH, ...her.polish, transitions: false };
  her.attachment = null;
  her.transform.position = [...at];
  her.transform.rotationDeg = [0, yaw + 180, 0];
  her.pose.clipId = 'clip.idle_breathing';
  t.attachAt(her, 0, null, pose(at, yaw + 180), 'clip.idle_breathing');
  t.place(her, 0, at, yaw + 180);
  t.lookAt(her, man);
  t.expression(her, 'expr_smirk', 0.2, 3.0, 0.85);
  t.voice(her, 'hmm', 0.5, 0.6);
  t.expression(man, 'expr_smile', 1.0, 1.6, 0.35);
  // 2. Under the cut she is turning, away from the cameras' side, to her back three quarters on him; her head stays on him
  //    (the look-at): a smirk over her shoulder.
  t.place(her, TURN - FRAME, at, yaw + 180);
  t.place(her, TURN, at, yaw + 150);
  t.turn(her, TURN + 0.05, TURNED, yaw + 150, yaw + SHOULDER);
  t.expression(her, 'expr_smirk', TURNED - 0.1, 1.5, 0.95);
  t.place(her, POV - FRAME, at, yaw + SHOULDER);
  // 3. Under the cut to his eyes she is on all fours, a forearm's length from his face; she backs up into it.
  foursHer(t, p, her, man, body, POV);
  const final = FOURS.her.ahead + (FOURS.ahead[body] ?? 0);
  t.keys(her.id, 'attachment.offset.z', [
    [POV, round4(final + BACK_FROM)], [BACK_AT, round4(final + BACK_FROM)], [round2(BACK_AT + BACK_FOR * 0.55), round4(final + 0.1)], [round2(BACK_AT + BACK_FOR), round4(final)],
  ]);
  t.expression(man, 'expr_hold_breath', BACK_AT + BACK_FOR - 0.2, 2.2, 0.7);
  t.expression(her, 'expr_smirk', BACK_AT + 0.6, 2.6, 0.9);
  recline();
  // The cameras: her face, the two of them, and (under his eyes) the session's side on.
  const L = introLenses(p);
  const side = foursLenses(p).twoShot;
  const cam = (name: string, l: Lens): CameraEntity => {
    const c = t.shotCamera(name, l.eye, l.target, l.mm);
    c.aspect = '16:9';
    return c;
  };
  const face = cam('All fours · her face', L.herFace);
  const over = cam('All fours · over her shoulder', L.over);
  const two = cam('All fours · the two of them', L.two);
  const sideOn = cam('All fours · she backs up', { eye: side.eye, target: side.target, mm: side.mm });
  t.cuts([{ camera: face, at: 0 }, { camera: over, at: LINE_END }, { camera: two, at: TURN }, { camera: sideOn, at: POV }]);
  const pov = foursEyes(t, p, man, her);
  t.doc.timeline.duration = duration;
  t.doc.foley = { ...(t.doc.foley ?? {}), enabled: false };
  return {
    doc: t.doc, duration, him: man, her, pov,
    marks: { line: 0.1, lineEnd: LINE_END, pov: POV, sit: round2(BACK_AT + BACK_FOR) },
    line: p.id === 'kitchen' ? 'fours_wall' : 'fours_couch',
    lenses: [
      { name: 'All fours · her face', lens: L.herFace, herX: STAND_X, standing: true, facesHim: true },
      { name: 'All fours · over her shoulder', lens: L.over, herX: STAND_X, standing: true, facesHim: true },
      { name: 'All fours · the two of them', lens: L.two, herX: STAND_X, standing: true, facesHim: false },
    ],
  };
}

const round2 = (v: number): number => Math.round(v * 100) / 100;
const round4 = (v: number): number => Math.round(v * 10000) / 10000;

/**
 * Her head and shoulders from his side of her (she faces him; below the shoulders is not seen); over her shoulder from
 * behind her, down at him; and from his side once she has turned her back.
 */
export function introLenses(p: ReturnType<typeof foursPlace>): { herFace: Lens; over: Lens; two: Lens } {
  const at = (v: Vec3): Vec3 => foursAt(p, v);
  return {
    herFace: { eye: at([STAND_X - 0.82, 1.4, 0.36]), target: at([STAND_X - 0.05, 1.6, 0.02]), mm: 40 },
    over: { eye: at([1.75, 1.8, 0.6]), target: at([-0.1, 0.62, 0]), mm: 26 },
    two: { eye: at([-0.4, 1.35, 1.9]), target: at([0.4, 0.85, 0]), mm: 20 },
  };
}
