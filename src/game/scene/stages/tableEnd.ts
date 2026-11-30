// Dinner behind her chair at the table's end (docs/work/W3-seated.md; GAME_PLAN §5 "Dinner", the films' "Dinner
// judges"): on the lean runtime the dining table and its six chairs are baked into the house (the films took the chairs
// away for backless stools), and the island's bar stools are too tall for him (on all fours his face is 0.55 m up, their
// seats 0.66 m). So she sits sideways on the chair at the table's south end, turned toward the kitchen with its backrest
// at her right side, eating; her back over the seat's west edge, he is on all fours behind her, his face at her seat as
// the films have it (their stools 0.46 m, this seat 0.47 m; his nose 0.5 to 3 cm from her, never inside:
// tools/seatedProbe.ts). His answers are face and voice with a small lean of his head (his hands are on the floor),
// sniffing first. The
// lenses: his face and profile from the south (the kitchen's open side) just west of the backrest, her left side over
// the table, the wide and his legs from the south-west, her face head-and-shoulders only from the east; every one keeps
// the Bare camera rule (session/bareSafe.ts).
import type { SceneEvent } from '../../../animation/timeline/model.ts';
import type { CameraEntity, CharacterEntity, Vec3 } from '../../../document/types.ts';
import { pose } from '../../../../tools/boxFilmBuilder.ts';
import { floorKneel } from '../../../../tools/partyFilm/attach.ts';
import { type Beat, heavy, LongFilm } from '../../../../tools/longFilms/kit.ts';
import type { Answer } from '../../../../tools/longFilms/reactions.ts';
import type { ShotSet } from '../../../../tools/longFilms/shots.ts';
import { EAT_CLIP } from '../../data/activities.ts';
import type { HisLook } from '../../core/types.ts';
import type { Her } from '../../session/bareSafe.ts';
import { makeGirl, makeHim } from '../cast.ts';
import { povCamera } from './pov.ts';
import { cam16, type Stage, type StageInput } from './types.ts';

/** The chair at the table's south end (the house layout: it faces the table, north). */
export const TABLE_END = { piece: 'Dining chair (south end)', at: [-1.65, 0, -2.28] as Vec3, yaw: 180 };
/** She turns on it to face east (her back to the west, its backrest at her right). */
export const HER_YAW = 100;
const TURN = HER_YAW - TABLE_END.yaw;
/** Her back over the seat's west edge (m), toward his face; and toward her left, off the backrest at her right. */
const SIT_BACK = 0.11;
const OFF_BACKREST = 0.13;
/**
 * His knees behind her (m; on all fours his face reaches her seat from there, as the films' 0.88 m), per his body (the
 * skinny one is shorter and lower, the built one longer: tools/seatedProbe.ts).
 */
export const KNEES: Readonly<Record<HisLook['body'], number>> = { normal: 0.94, skinny: 0.915, built: 0.97, fit: 0.96 };
/** Where he looks: a little over her seat, so his head comes up (lower, it dipped into the seat's edge as he breathed). */
const LOOK_Y = 0.62;
/** Where she looks while she eats (her plate on the table, at her left). */
const PLATE: Vec3 = [-1.5, 0.78, -2.75];
/** His sniff's lean into her (the smell body's scale; on all fours only his neck and head move: family 'box'). */
const SNIFF_SCALE = 0.6;

const r3 = (v: number): number => Math.round(v * 1000) / 1000;
/** Her facing (east), the way back from her (west, where he kneels). */
const F: Vec3 = [1, 0, 0];
/** A point from the chair: `east` along her facing, `up`, `south` toward the kitchen's open side. */
export const fromChair = (east: number, up: number, south: number): Vec3 => [r3(TABLE_END.at[0] + east), r3(up), r3(TABLE_END.at[2] + south)];

/** What the lenses frame: her head and her bottom at the seat's edge, his face, back, knees and feet (on her line). */
export const SUBJECTS = {
  herHead: fromChair(0.02, 1.2, -0.17), herBottom: fromChair(-0.2, 0.56, -0.12), hisFace: fromChair(-0.25, 0.51, -0.13),
  hisBack: fromChair(-0.6, 0.56, -0.13), hisKnees: fromChair(-0.92, 0.15, -0.13), hisFeet: fromChair(-1.22, 0.1, -0.13),
} as const;
export type Subject = keyof typeof SUBJECTS;

export interface TableLens {
  eye: Vec3;
  target: Vec3;
  mm: number;
  name: string;
  /** What the shot is of (nothing of the room may hide them: seated.test.ts). */
  sees: readonly Subject[];
}

/** The station round the chair (pure: the tests check them against the kitchen and the Bare rule). */
export function tableLenses(): Record<'wide' | 'face' | 'profileL' | 'profileTight' | 'front' | 'herFace' | 'feet' | 'twoShot' | 'overShoulder' | 'top', TableLens> {
  const P = fromChair;
  const both: Subject[] = ['herHead', 'herBottom', 'hisFace', 'hisBack', 'hisKnees'];
  return {
    wide: { name: 'The dinner · wide', eye: P(-1.65, 1.6, 1.23), target: P(-0.35, 0.6, -0.02), mm: 20, sees: [...both, 'hisFeet'] },
    face: { name: 'His face at her seat', eye: P(-0.55, 0.75, 0.73), target: P(-0.25, 0.5, -0.1), mm: 32, sees: ['hisFace', 'herBottom'] },
    profileL: { name: 'His side profile', eye: P(-0.4, 0.55, 0.78), target: P(-0.25, 0.5, -0.1), mm: 45, sees: ['hisFace', 'herBottom'] },
    profileTight: { name: 'His side profile, tight', eye: P(-0.38, 0.56, 0.72), target: P(-0.25, 0.52, -0.1), mm: 50, sees: ['hisFace', 'herBottom'] },
    front: { name: 'Her at the table, over it', eye: P(-0.25, 1.5, -0.67), target: P(-0.2, 0.75, -0.1), mm: 30, sees: ['herHead', 'herBottom', 'hisFace'] },
    herFace: { name: 'Her face', eye: P(0.95, 1.22, -0.1), target: P(0, 1.18, -0.15), mm: 50, sees: ['herHead'] },
    feet: { name: 'His legs', eye: P(-0.95, 0.55, 0.98), target: P(-0.8, 0.25, -0.1), mm: 35, sees: ['hisBack', 'hisKnees', 'hisFeet'] },
    twoShot: { name: 'Side on, from the south-west', eye: P(-1.25, 0.95, 1.13), target: P(-0.2, 0.6, -0.08), mm: 26, sees: both },
    overShoulder: { name: 'Over her shoulder, down at him', eye: P(-0.1, 1.42, -0.4), target: P(-0.35, 0.45, -0.13), mm: 28, sees: ['hisFace', 'hisBack'] },
    top: { name: 'From above', eye: P(-0.5, 2.2, 0.15), target: P(-0.15, 0.5, -0.13), mm: 24, sees: ['herHead', 'herBottom', 'hisFace', 'hisBack'] },
  };
}

/** Where she sits for the Bare check (her hips on the chair, facing as she is turned). */
export const TABLE_HER: Her = {
  at: fromChair(-0.11, 0.56, -0.13), facing: [r3(Math.sin((HER_YAW * Math.PI) / 180)), 0, r3(Math.cos((HER_YAW * Math.PI) / 180))], shoulderY: 1.05,
};

function cameras(t: StageInput['t']): ShotSet {
  const l = tableLenses();
  const cam = (x: TableLens): CameraEntity => cam16(t, x.name, x.eye, x.target, x.mm);
  return {
    wide: cam(l.wide), face: cam(l.face), profileL: cam(l.profileL), profileTight: cam(l.profileTight), front: cam(l.front),
    herFace: cam(l.herFace), feet: cam(l.feet), twoShot: cam(l.twoShot), overShoulder: cam(l.overShoulder), top: cam(l.top),
  };
}

/** Dinner at the table's end: one girl on the chair, him behind her (the lean runtime's sessions are one girl). */
export function tableEndStage(o: StageInput): Stage {
  const t = o.t;
  const man = makeHim(t, o.him, o.dress, 'session');
  const girls = o.girls.slice(0, 1).map((g) => makeGirl(t, g, o.dress, 'session'));
  const her = girls[0]!;
  const a = t.seatOn(TABLE_END.piece, 'seat', 'clip.sit_couch', { yaw: TURN });
  // West along her back and north off the backrest: the offset is in the chair's frame, which faces north (turned half
  // round: its +X is world −X, its +Z world −Z).
  a.offset = [SIT_BACK, 0, OFF_BACKREST];
  her.attachment = structuredClone(a);
  her.pose.clipId = 'clip.sit_couch';
  t.attachAt(her, 0, a, pose(TABLE_END.at, HER_YAW), 'clip.sit_couch');
  // She keeps eating through it (a hand to the mouth now and then).
  t.block(her, 'upper', EAT_CLIP, 0, o.duration - 2, { loop: true, weight: 0.85, blendIn: 0, blendOut: 0.4 });
  t.lookAt(her, PLATE);
  t.expression(her, 'expr_smirk', 0.4, 2.4, 0.7);
  // On her line (she sits north of the chair's middle, off its backrest).
  const knees = fromChair(-KNEES[o.him.body], 0, -OFF_BACKREST);
  const k = floorKneel(knees, F, 'clip.all_fours');
  man.attachment = structuredClone(k);
  man.pose.clipId = 'clip.all_fours';
  man.transform.position = [...knees];
  t.attachAt(man, 0, k, pose(knees, HER_YAW), 'clip.all_fours');
  t.lookAt(man, fromChair(-0.15, LOOK_Y, -OFF_BACKREST));
  const shots = cameras(t);
  return {
    man, girls, guys: [], shots, opening: shots.wide, pov: hisEyes(t, man, her), posture: 'sitting', rider: null, riderY: 0,
    focus: fromChair(-0.25, 0.5, 0), after: { x: -2.6, z: -1.7, yaw: 90 }, afterActivity: 'eat',
    bare: [TABLE_HER],
    react: (b, e, answer) => judge(t, man, b, e, answer),
  };
}

/**
 * His answer on all fours (the films' judge: no limbs, his hands are on the floor): he sniffs first, always (his face
 * leans into her), then nothing more, a second sniff, a pleased sound, a gag or a cough, a disgusted head shake, or the
 * daze of the faint (his eyes close, his head sinks).
 */
function judge(t: LongFilm, man: CharacterEntity, b: Beat, e: SceneEvent, answer: Answer): void {
  const s = b.t + LongFilm.reach(b) - 0.8;
  const quiet = answer === 'none';
  t.smellBody(man, 'sniff', s, e, { family: 'box', scale: quiet ? SNIFF_SCALE * 0.6 : SNIFF_SCALE, length: 2.4 });
  t.expression(man, 'expr_sniff', s, 2.4, quiet ? 0.7 : 0.9);
  t.voice(man, 'sniff', s + 0.8, quiet ? 0.5 : 0.8);
  const a = s + 2.4;
  switch (answer) {
    case 'none':
      return;
    case 'sniff':
      // A second sniff, no nod (on all fours a nod dipped his head into the seat's edge).
      t.expression(man, 'expr_sniff', a, 1.6, 0.8);
      t.voice(man, 'sniff', a + 0.3, 0.6);
      return;
    case 'enjoy':
      t.expression(man, 'expr_relief', a, 2.0, 0.8);
      t.voice(man, 'mmm', a + 0.2, 0.7);
      return;
    case 'gag':
      t.smellBody(man, 'gag', a - 0.2, e, { family: 'box', scale: 0.8, length: 1.6 });
      t.expression(man, 'expr_stink_shut', a - 0.2, 3.0, 1);
      t.voice(man, heavy(b.kind) ? 'cough' : 'gag', a + 0.3, 0.6);
      return;
    case 'protest':
      t.expression(man, 'expr_disgusted', a - 0.2, 2.8, 0.95);
      t.block(man, 'head', 'clip.shake_no', a + 0.1, 2.0, { blendIn: 0.2, blendOut: 0.3 });
      t.voice(man, 'disgust', a + 0.4, 0.6);
      return;
    case 'tapout':
      t.expression(man, 'expr_stink_shut', a - 0.2, 2.4, 1);
      t.voice(man, 'cough', a + 0.2, 0.6);
      t.smellBody(man, 'daze', a + 1.2, e, { family: 'box', scale: 1, length: 3.4 });
      t.expression(man, 'expr_eyes_closed', a + 1.4, 3.4, 0.9);
      t.voice(man, 'sigh', a + 1.8, 0.5);
      return;
  }
}

/**
 * His view on all fours at her seat (off with Bare): behind his head, off to the side away from the table (E3Z: the
 * table's edge beside the lens drew a plank across her), at the small of her back.
 */
function hisEyes(t: StageInput['t'], man: CharacterEntity, her: CharacterEntity): CameraEntity {
  return povCamera(t, man, her, { eyes: fromChair(-0.3, 0.6, 0), offset: [-0.14, 0.04, -0.2], space: 'target', bone: 'spine_01', frame: [0, 0.1], mm: 13 });
}
