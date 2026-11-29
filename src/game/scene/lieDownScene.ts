// The lie-down cut scene before the floor face-sit (docs/work/W6-session-place-and-bare.md §3; the user: "if i say lie
// me down, or a session starts in any case, there has to be the cutscene, where he lies down and she sits on him"). At
// the session's place (the rug or the kitchen floor: stages/floorPlaces.ts), built with the film kit like the Sniff
// scenes and baked as the session set's `intro` part (tools/gamePack/anims.ts):
//   1. her head and shoulders, a smirk, while she says her line (the dialog box: "Lay down, I've got a few for you.");
//   2. he turns and lies down on his back (the kit's derived lie-down into the session's lying pose, his head back);
//   3. she, still standing, steps up to his crown (facing his feet, the way she sits) and her sit-down carries her over
//      his head into the squat, her feet either side of it (game-runner/notes/W6.md D11: the kit's walk plants its feet
//      a hand's width apart, so a walk over his head stood a foot in it);
//   4. just before she sits the camera is on his eyes looking up at her (the game shows `pov` from `marks.pov`; with
//      Bare there is no POV: the camera track has a side shot there), and she sits down onto his face (the derived
//      sit-down into the session's face-sit);
//   5. two seconds on that view; the session's setup follows from her seated.
// The session's dress (Bare allowed: every lens is beside her or behind her, her face head and shoulders only).
import type { CameraEntity, CharacterEntity, SceneDoc, Vec3 } from '../../document/types.ts';
import { pose } from '../../../tools/boxFilmBuilder.ts';
import { filmLook } from '../../../tools/filmLook.ts';
import { FRAME } from '../../../tools/partyFilm/builder.ts';
import type { FartGirlId } from '../core/contracts.ts';
import type { DressLevel, HisLook } from '../core/types.ts';
import type { Lens } from '../session/bareSafe.ts';
import { makeGirl, makeHim, parkOthers } from './cast.ts';
import { gameFilm, type LightingPreset } from './house.ts';
import { BEYOND_CROWN, floorLie, floorSeat, hisEyesAim, seatY } from './stages/floor.ts';
import { type FloorLens, type FloorPlace, floorPlace, herYawOf, type IntroLensRole, placeAt } from './stages/floorPlaces.ts';
import { povCamera } from './stages/pov.ts';

export interface LieDownInput {
  him: HisLook;
  dress: DressLevel;
  preset: LightingPreset;
  /** The girl on him (Sophie by default; never the sister). */
  girl?: FartGirlId;
  /** The session's place ('rug' or 'kitchen'). */
  place?: string;
  seed: number;
}

export interface LieDownScene {
  doc: SceneDoc;
  duration: number;
  him: CharacterEntity;
  her: CharacterEntity;
  /** His eyes (on air from `marks.pov` unless Bare). */
  pov: CameraEntity;
  /** Scene seconds: her line shown from `line` to `lineEnd`, the camera on his eyes from `pov`, her seat key `sit`. */
  marks: { line: number; lineEnd: number; pov: number; sit: number };
  /** Every film lens with where she is while it is on air (the Bare camera rule's check). */
  lenses: Array<{ name: string; lens: Lens; her: { along: number; standing: boolean } }>;
}

/** clip.sit_down's length (s; the female and male clips): the derived sit-down plays it after her seat key. */
const SIT_DOWN = 1.3;
/** Her line, then the cut to the wide where he turns and lies down. */
const LINE_END = 2.4;
const LIE = LINE_END + 0.25;
/** Where he stands before he lies down (along his body from his face: his hips land near 0.53 as he sits back). */
const HIM_STAND = 0.75;
/**
 * She steps from where she stood (BEYOND_CROWN) to just beyond his crown, slowly (the walk clip at 0.45): its first
 * step lands half a metre ahead (the ball of her foot 9-11 cm beyond his crown), the second brings her feet together
 * there, her toes clear of his hair; the sit-down then carries her 0.4 m on into the squat over his face (scratch probe
 * in game-runner/notes/W6.md D11: her feet and shins never in his head).
 */
const STEP_AT = LIE + 1.45;
const STRADDLE = -0.36;
const STEP_SPEED = 0.68;
/** Two seconds on the view once she is down (the derived sit-down's clip ends SIT_DOWN after the key). */
const HOLD = 2.0;

export function buildLieDownScene(o: LieDownInput): LieDownScene {
  const p = floorPlace(o.place);
  const t = gameFilm('Pass Out · lie down', o.preset, 20);
  for (const name of p.clear) {
    const piece = t.doc.order.map((id) => t.doc.entities[id]).find((e) => e?.kind === 'prop' && e.name === name && e.cellId === p.cell);
    if (piece) t.removePiece(piece.name);
  }
  const girl = o.girl ?? 'sophie';
  const man = makeHim(t, o.him, o.dress, 'session');
  const her = makeGirl(t, girl, o.dress, 'session');
  parkOthers(t, [girl], o.dress);
  const feetYaw = herYawOf(p);
  const headYaw = feetYaw + 180;
  // 1. Facing each other: she beyond his crown (facing his feet), he where he will lie (facing her).
  const herAt = placeAt(p, [BEYOND_CROWN, 0, 0]);
  const himAt = placeAt(p, [HIM_STAND, 0, 0]);
  standAt(t, her, herAt, feetYaw);
  standAt(t, man, himAt, headYaw);
  t.lookAt(her, man);
  t.lookAt(man, her);
  t.expression(her, 'expr_smirk', 0.2, 2.8, 0.85);
  t.voice(her, 'hmm', 0.5, 0.6);
  t.expression(man, 'expr_smile', 0.9, 1.5, 0.35);
  // 2. Under the cut to the wide he has turned toward where his feet go; he lies down (the derived lie-down).
  t.place(man, LINE_END - FRAME, himAt, headYaw);
  t.place(man, LINE_END, himAt, feetYaw);
  const { lie } = floorLie(p);
  t.attachAt(man, LIE, lie, pose(himAt, feetYaw), 'clip.lie_back');
  t.block(man, 'head', 'clip.lie_head_back', LIE + 1.0, 30, { loop: true, blendIn: 0.6, blendOut: 0.4 });
  // 3. She steps over his head.
  const straddle = placeAt(p, [STRADDLE, 0, 0]);
  const arrived = t.walkFrom(her, [herAt, straddle], STEP_AT, feetYaw, { speed: STEP_SPEED, clipSpeed: 0.45, clipId: 'clip.walk_happy' });
  t.expression(her, 'expr_smirk', STEP_AT - 0.2, 2.4, 0.9);
  // 4. His eyes, then she sits down onto his face (the derived sit-down), her feet flat beside his head.
  const povAt = round2(arrived + 0.1);
  const sit = round2(arrived + 0.5);
  t.attachAt(her, sit, floorSeat(man.id, o.him.body), pose(straddle, feetYaw), 'clip.sit_couch');
  t.keys(her.id, 'attachment.offset.y', [[sit, seatY(o.him.body)]]);
  t.legs(her, sit, 'crouching');
  t.expression(man, 'expr_hold_breath', sit + 0.3, 2.2, 0.7);
  t.expression(her, 'expr_smirk', sit + 1.0, 2.6, 0.8);
  const duration = round2(sit + SIT_DOWN + HOLD);
  // The cameras: her face (head and shoulders), the wide side on, her step from the side, her sitting down from the
  // side (the Bare view at the POV mark). His eyes: the session's lens (stages/floor.ts).
  const L = lenses(p);
  const cams = Object.fromEntries(Object.entries(L).map(([k, l]) => [k, cam16(t, l.name, l.lens)])) as Record<keyof typeof L, CameraEntity>;
  t.cuts([
    { camera: cams.herFace, at: 0 },
    { camera: cams.wide, at: LINE_END },
    { camera: cams.step, at: STEP_AT - 0.1 },
    { camera: cams.sitting, at: povAt },
  ]);
  const pov = povCamera(t, man, her, hisEyesAim(p));
  filmLook(t.doc);
  t.doc.timeline.duration = duration;
  // The other cast is out of the scene; no automatic foley over a short scene that the game plays once.
  t.doc.foley = { ...(t.doc.foley ?? {}), enabled: false };
  return {
    doc: t.doc, duration, him: man, her, pov, marks: { line: 0.1, lineEnd: LINE_END, pov: povAt, sit },
    lenses: [
      { name: L.herFace.name, lens: L.herFace.lens, her: { along: BEYOND_CROWN, standing: true } },
      { name: L.wide.name, lens: L.wide.lens, her: { along: BEYOND_CROWN, standing: true } },
      { name: L.step.name, lens: L.step.lens, her: { along: BEYOND_CROWN, standing: true } },
      { name: L.step.name, lens: L.step.lens, her: { along: STRADDLE, standing: true } },
      { name: L.sitting.name, lens: L.sitting.lens, her: { along: STRADDLE, standing: true } },
      { name: L.sitting.name, lens: L.sitting.lens, her: { along: 0.07, standing: false } },
    ],
  };
}

const round2 = (v: number): number => Math.round(v * 100) / 100;

function standAt(t: ReturnType<typeof gameFilm>, c: CharacterEntity, at: Vec3, yaw: number): void {
  c.attachment = null;
  c.transform.position = [...at];
  c.transform.rotationDeg = [0, yaw, 0];
  c.pose.clipId = 'clip.idle_breathing';
  t.attachAt(c, 0, null, pose(at, yaw), 'clip.idle_breathing');
  t.place(c, 0, at, yaw);
}

/**
 * The scene's film lenses ([along, up, side] from his face, as the session's: floorPlaces.ts), each where a place has
 * its own (`introLenses`: the kitchen's wide stands clear of the bar stools).
 */
const LENSES: Readonly<Record<IntroLensRole, FloorLens>> = {
  // From his side of her, a metre off: her head and shoulders (she faces his feet; Bare is below). Sophie stands tall
  // (eyes 1.73 m, collarbones 1.46 m): aimed at 1.47 m the frame held her chin and chest.
  herFace: { name: 'Lie down · her face', eye: [BEYOND_CROWN + 0.9, 1.62, 0.38], target: [BEYOND_CROWN, 1.66, 0], mm: 45 },
  wide: { name: 'Lie down · the two of them', eye: [0.25, 1.6, 2.3], target: [0.0, 0.55, 0], mm: 22 },
  step: { name: 'Lie down · she steps over him', eye: [-0.3, 0.95, 1.7], target: [-0.45, 0.55, 0], mm: 26 },
  sitting: { name: 'Lie down · she sits down', eye: [0.1, 0.6, 1.35], target: [0.0, 0.45, 0], mm: 32 },
};

export function lenses(p: FloorPlace): Record<IntroLensRole, { name: string; lens: Lens }> {
  const out = {} as Record<IntroLensRole, { name: string; lens: Lens }>;
  for (const [role, base] of Object.entries(LENSES) as Array<[IntroLensRole, FloorLens]>) {
    const l = { ...base, ...p.introLenses[role] };
    out[role] = { name: l.name, lens: { eye: placeAt(p, l.eye), target: placeAt(p, l.target), mm: l.mm } };
  }
  return out;
}

function cam16(t: ReturnType<typeof gameFilm>, name: string, lens: Lens): CameraEntity {
  const c = t.shotCamera(name, lens.eye, lens.target, lens.mm);
  c.aspect = '16:9';
  return c;
}
