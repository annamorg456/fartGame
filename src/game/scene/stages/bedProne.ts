// Bedtime with both lying flat (the user, 2026-11-30: "they both lay basically flat"; "he goes face flat on her butt"):
// she lies on her stomach on the bed's north half, her head on the pillow turned to his side; he lies on his stomach across
// the bed beside her legs (a man's length does not fit between her hips and the foot: his feet hang over the south edge;
// at 42 degrees his chest was in her thigh), his face down flat on her seat,
// an arm over her thighs.
//   bed_pillow   no duvet: "your pillow is this one" (scene/bedtimeScenes.ts)
//   dutch_flat   the duvet over them, up to her shoulders: "you'll stay here all night then"; lenses under it at his face
// House coordinates (the bed at (-0.37, 0, 2.95), yaw 90, head end west: bed-local (x, z) is house (-0.37 + z, 2.95 - x)).
// With Bare she is bare below: lying on her stomach, every lens is above, behind her line or at her face.
import type { CameraEntity, CharacterEntity, Vec3 } from '../../../document/types.ts';
import type { Attachment } from '../../../interaction/attachment/model.ts';
import { pose } from '../../../../tools/boxFilmBuilder.ts';
import { LongFilm } from '../../../../tools/longFilms/kit.ts';
import type { ShotSet } from '../../../../tools/longFilms/shots.ts';
import type { HisLook } from '../../core/types.ts';
import { makeGirl, makeHim } from '../cast.ts';
import { povCamera } from './pov.ts';
import { cam16, type Stage, type StageInput } from './types.ts';

/**
 * His place on lie_right (m in the seat's frame: x to his left, y up, z toward his head; degrees), measured with
 * `npx tsx tools/bedProneProbe.ts`: his nose on her seat, his knees and feet on the mattress.
 */
export const FACE_REST = {
  offset: [-0.455, -0.01, -0.385] as [number, number, number], yaw: -70,
  /** A correction of the height per body type of his (a broader chest holds his face higher). */
  body: { normal: 0, skinny: 0.008, built: -0.02, fit: -0.01 } as Record<HisLook['body'], number>,
};

/** Her place on lie_left: a hand's width toward the bed's north edge and the headboard (his legs need the room). */
const HER_PLACE: Vec3 = [-0.1, 0, 0.05];

/** Her seat (the middle of it, as she lies), her face on the pillow, his face on her seat. */
export const SEAT: Vec3 = [-0.5, 0.79, 2.5];
export const HER_FACE: Vec3 = [-1.24, 0.84, 2.54];
export const HIS_FACE: Vec3 = [-0.48, 0.82, 2.56];

/** Under the duvet, at his face on her seat: from her far side (north), beside her hips. With Bare: side on only. */
export const FLAT_LENSES = {
  face: { name: 'Under the duvet · his face on her', eye: [-0.26, 0.95, 2.2] as Vec3, target: [-0.45, 0.83, 2.58] as Vec3, mm: 16 },
  tight: { name: 'Under the duvet · his face, tight', eye: [-0.22, 0.92, 2.28] as Vec3, target: [-0.46, 0.83, 2.57] as Vec3, mm: 22 },
  two: { name: 'Under the duvet · the two of them', eye: [-0.36, 1.0, 2.2] as Vec3, target: [-0.42, 0.8, 2.64] as Vec3, mm: 14 },
  side: { name: 'Under the duvet · from her side', eye: [-0.46, 0.94, 2.2] as Vec3, target: [-0.45, 0.82, 2.58] as Vec3, mm: 18 },
} as const;

/** Her for the Bare rule: lying on her stomach, her head west, her front on the mattress. */
export const PRONE_HER = { at: [-0.53, 0.68, 2.47] as Vec3, facing: [0, -1, 0] as Vec3, shoulderY: 0.72 };

/** She lies on her stomach on the bed's north half. */
export const herProne = (t: StageInput['t']): Attachment & { clipId: string } => t.seatOn('Bed', 'lie_left', 'clip.lay_front', { offset: HER_PLACE });

/** He lies on his stomach, his face on her seat. */
export function hisFaceRest(t: StageInput['t'], body: HisLook['body']): Attachment & { clipId: string } {
  const [x, y, z] = FACE_REST.offset;
  return t.seatOn('Bed', 'lie_right', 'clip.lay_front', { offset: [x, Math.round((y + (FACE_REST.body[body] ?? 0)) * 1000) / 1000, z], yaw: FACE_REST.yaw });
}

/** A character on the bed from scene time 0 with a looping clip. */
export function layOn(t: StageInput['t'], c: CharacterEntity, a: Attachment & { clipId: string }, clip: string, duration: number, free: Vec3): void {
  c.attachment = structuredClone(a);
  c.pose.clipId = a.clipId;
  t.attachAt(c, 0, a, pose([...free], 180));
  t.block(c, 'base', clip, 0, duration, { loop: true, blendIn: 0, blendOut: 0 });
}

export function proneStage(o: StageInput, covered: boolean): Stage {
  const t = o.t;
  const man = makeHim(t, o.him, o.dress, 'session');
  const girls = o.girls.map((g) => makeGirl(t, g, o.dress, 'session'));
  const her = girls[0]!;
  if (covered) {
    const blanket = t.blanket('Bed', 1.0);
    blanket.leak = 0.35;
    blanket.cutawaySide = 'r';
    t.keys(blanket.id, 'blanket.cutaway', [[0, 0]]);
  }
  layOn(t, her, herProne(t), 'clip.prone_pillow', o.duration, [-0.65, 0, 1.6]);
  layOn(t, man, hisFaceRest(t, o.him.body), 'clip.prone_face_rest', o.duration, [0.3, 0, 4.3]);
  girls.slice(1).forEach((g, i) => {
    const spot: Vec3 = [0.9 + i * 0.6, 0, 4.3];
    g.attachment = null;
    g.transform.position = [...spot];
    g.transform.rotationDeg = [0, -150, 0];
    g.pose.clipId = 'clip.idle_breathing';
  });
  t.expression(man, 'expr_eyes_closed', 0.3, 2.4, 0.7);
  t.expression(her, 'expr_smirk', 0.6, 2.0, 0.85);
  const shots = covered ? flatCameras(t) : pillowCameras(t);
  return {
    man, girls, guys: [], shots, opening: shots.wide,
    // His face is in her: his eyes a little back and up from it, her seat before them, her back and her head beyond.
    pov: povCamera(t, man, her, { eyes: HIS_FACE, offset: [0.2, 0.15, 0.1], bone: 'spine_02', frame: [0, 0.4], mm: 14 }),
    posture: 'lying', rider: null, riderY: 0,
    focus: SEAT, after: { x: 0.9, z: 1.6, yaw: -90 }, afterActivity: 'bed_phone',
    ...(covered ? {} : { bare: [PRONE_HER] }),
    // Face down: the lying moves of the reactions are for a man on his back. His voice, a small lift of the head, sniffing
    // first (his face is in her: the sniff is heard and seen in his shoulders).
    react: (b, event, answer) => {
      const at = b.t + LongFilm.reach(b) - 0.6;
      t.expression(man, 'expr_sniff', at, 1.1, 0.9);
      t.smellBody(man, 'sniff', at, event, { family: 'lie_front', scale: 0.55, length: 2.2 });
      t.voice(man, 'sniff', at + 0.3, 0.6);
      const after = at + 1.2;
      if (answer === 'enjoy') {
        t.expression(man, 'expr_relief', after, 2.0, 0.8);
        t.voice(man, 'mmm', after + 0.3, 0.6);
      } else if (answer === 'gag' || answer === 'protest' || answer === 'tapout') {
        t.expression(man, 'expr_stink_shut', after, answer === 'tapout' ? 3.4 : 2.6, 0.95);
        t.smellBody(man, 'notice', after, event, { family: 'lie_front', scale: 0.7, length: 2.2 });
        t.voice(man, answer === 'protest' ? 'disgust' : 'cough', after + 0.5, 0.6);
      } else if (answer === 'none') t.expression(man, 'expr_eyes_closed', after, 1.6, 0.6);
    },
  };
}

export const bedPillowStage = (o: StageInput): Stage => proneStage(o, false);
export const dutchFlatStage = (o: StageInput): Stage => proneStage(o, true);

/** No duvet: from the room's side, the foot and above (she lies on her front: nothing of it shows). */
function pillowCameras(t: StageInput['t']): ShotSet {
  const cam = (n: string, eye: Vec3, target: Vec3, mm: number): CameraEntity => cam16(t, n, eye, target, mm);
  return {
    wide: cam('The bed · wide', [1.5, 1.45, 1.75], [-0.4, 0.68, 2.75], 24),
    face: cam('His face on her', [-0.12, 1.02, 1.8], [-0.46, 0.83, 2.56], 38),
    profileR: cam('His face on her, from the pillows', [-1.3, 1.35, 3.1], [-0.45, 0.82, 2.6], 34),
    profileL: cam('His face on her, side on', [-0.35, 1.02, 1.4], [-0.44, 0.82, 2.6], 34),
    profileTight: cam('His face on her, tight', [-0.1, 1.0, 1.95], [-0.46, 0.84, 2.56], 48),
    herFace: cam('Her face', [-0.95, 0.98, 3.75], HER_FACE, 44),
    front: cam('Her face and him behind', [-0.75, 1.3, 4.35], [-0.75, 0.8, 2.6], 30),
    feet: cam('From the foot of the bed', [1.5, 1.2, 2.9], [-0.4, 0.75, 2.75], 26),
    twoShot: cam('Side on', [-0.3, 1.3, 4.5], [-0.5, 0.75, 2.8], 24),
    top: cam('From above', [0.1, 2.3, 2.9], [-0.5, 0.6, 2.7], 22),
  };
}

/** The duvet over them: outside (the wide, her face, the bump, the hem) and under it at his face. */
function flatCameras(t: StageInput['t']): ShotSet {
  const cam = (n: string, eye: Vec3, target: Vec3, mm: number): CameraEntity => cam16(t, n, eye, target, mm);
  const inside = (l: { name: string; eye: Vec3; target: Vec3; mm: number }): CameraEntity => {
    const c = cam(l.name, l.eye, l.target, l.mm);
    c.near = 0.03;
    return c;
  };
  return {
    wide: cam('Under the covers', [1.9, 1.7, 1.75], [-0.45, 0.66, 2.9], 24),
    face: inside(FLAT_LENSES.face),
    profileL: inside(FLAT_LENSES.side),
    profileTight: inside(FLAT_LENSES.tight),
    twoShot: inside(FLAT_LENSES.two),
    herFace: cam('Her face', [-0.95, 0.98, 3.75], HER_FACE, 44),
    feet: cam('The bump', [1.35, 1.3, 2.35], [-0.5, 0.78, 2.6], 30),
    front: cam('Her face and the bump', [-0.75, 1.3, 4.35], [-0.75, 0.8, 2.6], 30),
  };
}
