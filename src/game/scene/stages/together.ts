// All the girls on him at the same time (the user, 2026-11-30: "when i select with more friends 'both at the same time'
// it's still one after the other. they should be both, at the same time"): on the living room floor and on the bed.
//   the first   squats on the lower half of his face, facing his feet (the face-sit's own seat, moved toward his feet)
//   the second  squats on the upper half, facing beyond his crown: butt to butt with the first, his nose between them
//   the third   standing beside his head, bent forward away from him, her hips pushed back at his face
// Every girl farts on every beat (tools/gamePack/togetherSets.ts writes the others'). The first two face along his body
// and the third away from him to `away`, so every lens is on the other side of him, or above (the Bare rule).
import type { CameraEntity, CharacterEntity, Vec3 } from '../../../document/types.ts';
import type { Attachment } from '../../../interaction/attachment/model.ts';
import { pose } from '../../../../tools/boxFilmBuilder.ts';
import { FACE_DEEPER } from '../../../../tools/filmLook.ts';
import { faceSit, floorLayBack, yawOf } from '../../../../tools/partyFilm/attach.ts';
import type { ShotSet } from '../../../../tools/longFilms/shots.ts';
import { makeGirl, makeHim } from '../cast.ts';
import { settle } from './floor.ts';
import { povCamera } from './pov.ts';
import { cam16, type Stage, type StageInput } from './types.ts';

export type TogetherPlace = 'rug' | 'bed';

interface Place {
  /** His face. */
  face: Vec3;
  /** Along his body toward his feet, and the side away from the cameras (the third girl's). */
  feet: Vec3;
  away: Vec3;
  /** The height the girls' feet, knees and hands are on. */
  ground: number;
  after: { x: number; z: number; yaw: number };
  afterActivity: 'tv' | 'bed_phone';
}

export const TOGETHER_PLACES: Readonly<Record<TogetherPlace, Place>> = {
  // South of the couch far enough for the third girl between it and him; the cameras south of him.
  rug: { face: [-5.75, 0.26, 3.2], feet: [1, 0, 0], away: [0, 0, -1], ground: 0, after: { x: -4.3, z: 2.55, yaw: 180 }, afterActivity: 'tv' },
  // On the bed's north half, a little down from the pillow (the second girl needs the room before the headboard); the
  // cameras north of him, the third girl on the bed's south half.
  bed: { face: [-0.56, 0.82, 2.57], feet: [1, 0, 0], away: [0, 0, 1], ground: 0.58, after: { x: 0.9, z: 1.6, yaw: -90 }, afterActivity: 'bed_phone' },
};

/**
 * Where each girl is (m): the first two's seat point up his spine from the face-sit's own, their heights (attachment
 * offset y), how far ahead of it they sit and how they lean (pitch, degrees); the third's knees from his face: aside,
 * along; her height. Measured with `npx tsx tools/togetherProbe.ts`.
 */
export const TOGETHER = {
  first: { y: { rug: -0.035, bed: -0.005 }, ahead: 0.08, pitch: 0 },
  second: { y: { rug: -0.06, bed: -0.03 }, ahead: 0.065, pitch: 0 },
  upSpine: 0.65,
  third: { aside: 0.5, along: 0.0 },
  /** How far he lies down from the pillow on the bed (m). */
  bedDown: 0.5,
};

const at = (p: Place, along: number, aside: number, up = 0): Vec3 => [
  Math.round((p.face[0] + along * p.feet[0] + aside * p.away[0]) * 1e4) / 1e4, up, Math.round((p.face[2] + along * p.feet[2] + aside * p.away[2]) * 1e4) / 1e4,
];

function seat(manId: string, facing: 'feet' | 'crown', s: { ahead: number; pitch: number }, y: number): Attachment & { clipId: string } {
  const a = faceSit(manId, facing, y);
  if (a.autoFrame) a.autoFrame.position = [0, TOGETHER.upSpine, 0.092];
  a.offset = [0, y, s.ahead];
  if (s.pitch) a.rotationDeg = { yaw: 0, pitch: s.pitch, roll: 0 };
  return a;
}

export function togetherStage(o: StageInput, where: TogetherPlace): Stage {
  const t = o.t;
  const p = TOGETHER_PLACES[where];
  if (where === 'rug') {
    for (const name of ['Coffee table', 'Books']) {
      const piece = t.doc.order.map((id) => t.doc.entities[id]).find((e) => e?.kind === 'prop' && e.name === name && e.cellId === 'living');
      if (piece) t.removePiece(piece.name);
    }
  }
  const man = makeHim(t, o.him, o.dress, 'session');
  const girls = o.girls.map((g) => makeGirl(t, g, o.dress, 'session'));
  layHim(t, man, where, o.duration);
  const faceOn = (her: CharacterEntity, facing: 'feet' | 'crown', s: { y: Record<TogetherPlace, number>; ahead: number; pitch: number }): void => {
    const y = s.y[where];
    const a = seat(man.id, facing, s, y);
    const yaw = yawOf(facing === 'feet' ? p.feet : [-p.feet[0], 0, -p.feet[2]]);
    her.attachment = structuredClone(a);
    her.pose.clipId = 'clip.sit_couch';
    const stand = at(p, facing === 'feet' ? -0.85 : 0.85, 0);
    her.transform.position = [...stand];
    her.transform.rotationDeg = [0, yaw, 0];
    t.attachAt(her, 0, a, pose(stand, yaw), 'clip.sit_couch');
    t.keys(her.id, 'attachment.offset.y', [[0, y]]);
    t.legs(her, 0, 'crouching');
    t.lookAt(her, at(p, facing === 'feet' ? 1.2 : -1.2, 0, p.ground + 0.65));
  };
  const [first, second, third] = girls;
  faceOn(first!, 'feet', TOGETHER.first);
  if (second) faceOn(second, 'crown', TOGETHER.second);
  if (third) {
    // Standing, bent forward away from him, her hips pushed back at his face. (The kit's free keys drop the height:
    // hers keeps the mattress's.)
    const spot = at(p, TOGETHER.third.along, TOGETHER.third.aside, p.ground);
    const yaw = yawOf(p.away);
    const stand = { ...pose(spot, yaw), position: [...spot] as Vec3 };
    third.attachment = null;
    third.pose.clipId = 'clip.stand_hips_back_shake';
    third.transform.position = [...spot];
    third.transform.rotationDeg = [0, yaw, 0];
    t.attachAt(third, 0, null, stand, 'clip.stand_hips_back_shake');
    ((t.doc.timeline.tracks[third.id] ??= {}).transformKeys ??= []).push({ t: 0, value: structuredClone(stand), easing: 'linear' });
    t.block(third, 'base', 'clip.stand_hips_back_shake', 0, o.duration, { loop: true, blendIn: 0, blendOut: 0 });
  }
  t.expression(first!, 'expr_smirk', 0.4, 2.6, 0.8);
  if (second) t.expression(second, 'expr_smile', 0.7, 2.6, 0.6);
  if (third) t.expression(third, 'expr_smirk', 1.0, 2.6, 0.8);
  t.expression(man, 'expr_hold_breath', 0.6, 2.4, 0.85);
  const riderY = TOGETHER.first.y[where] - FACE_DEEPER;
  t.riderY = TOGETHER.first.y[where];
  const shots = cameras(t, p, where);
  const settled = new Set<string>();
  const hips = p.ground + 0.35;
  return {
    man, girls, guys: [], shots, opening: shots.wide,
    pov: povCamera(t, man, first!, { eyes: p.face, offset: [-p.away[0] * 0.2, 0.02, -p.away[2] * 0.2], bone: 'spine_02', frame: [0, 0.2], up: [-p.feet[0], 0, -p.feet[2]], mm: 14 }),
    posture: 'lying', rider: first!, riderY,
    focus: p.face, after: { ...p.after }, afterActivity: p.afterActivity,
    bare: [
      { at: at(p, 0.13, 0, hips), facing: [...p.feet] as Vec3, shoulderY: p.ground + 0.85 },
      { at: at(p, -0.13, 0, hips), facing: [-p.feet[0], 0, -p.feet[2]], shoulderY: p.ground + 0.85 },
      { at: at(p, 0, 0.45, p.ground + 0.5), facing: [...p.away] as Vec3, shoulderY: p.ground + 0.5 },
    ],
    settle: (from) => settle(t.doc, first!, man, riderY, from, settled),
  };
}

const LIE = 'clip.lie_back';

/** He lies on his back, his head tipped back. */
function layHim(t: StageInput['t'], man: CharacterEntity, where: TogetherPlace, duration: number): void {
  const p = TOGETHER_PLACES[where];
  if (where === 'bed') {
    const lie = t.seatOn('Bed', 'lie_left', 'clip.lie_back', { offset: [0, 0, TOGETHER.bedDown] });
    man.attachment = structuredClone(lie);
    man.pose.clipId = 'clip.lie_back';
    t.attachAt(man, 0, lie, pose([0.3, 0, 1.9], 180), LIE);
  } else {
    const pelvis = at(p, 0.53, 0);
    const lie = floorLayBack(pelvis, p.feet);
    lie.offset = [0, 0.03, 0];
    man.attachment = structuredClone(lie);
    man.pose.clipId = 'clip.lie_back';
    man.transform.position = [...pelvis];
    t.attachAt(man, 0, lie, pose(pelvis, 0), LIE);
  }
  man.pose.clipId = LIE;
  t.lookAt(man, at(p, -0.2, 0, p.ground + 1.5));
  t.block(man, 'head', 'clip.lie_head_back', 0, duration - 1, { loop: true, blendIn: 0, blendOut: 0.4 });
}

/** Offsets from his face: [along toward his feet, up, toward the cameras' side]. */
function cameras(t: StageInput['t'], p: Place, where: TogetherPlace): ShotSet {
  const pt = ([along, up, side]: Vec3): Vec3 => at(p, along, -side, p.ground + up);
  const cam = (n: string, eye: Vec3, target: Vec3, mm: number): CameraEntity => cam16(t, n, pt(eye), pt(target), mm);
  const bed = where === 'bed';
  return {
    wide: cam('All of them · wide', bed ? [-0.25, 1.25, 1.35] : [0.85, 1.6, 1.65], bed ? [0.2, 0.4, 0] : [0.1, 0.4, 0.05], bed ? 17 : 20),
    twoShot: cam('All of them · side on', bed ? [0.55, 0.95, 1.5] : [0.4, 0.95, 1.75], [0.0, 0.45, 0], bed ? 20 : 24),
    profileL: cam('His face between them', [0.0, 0.32, bed ? 1.0 : 1.2], [0.0, 0.22, 0], bed ? 34 : 38),
    profileTight: cam('His face between them, tight', [0.02, 0.28, bed ? 0.8 : 0.9], [0.0, 0.2, 0], bed ? 42 : 48),
    face: cam('His face, from above', [0.0, 0.85, 0.95], [0.0, 0.25, 0], 34),
    front: cam('The girls, from the side', [0.0, 0.95, bed ? 1.35 : 1.5], [0.0, 0.6, 0], 24),
    herFace: cam('Her face', [1.05, 0.72, 0.42], [0.28, 0.9, 0.0], 48),
    feet: cam('His legs', [1.7, 0.5, 1.1], [1.2, 0.15, 0], 45),
    top: cam('From above', [0.1, 2.0, 0.5], [0.0, 0.3, 0.05], 26),
  };
}
