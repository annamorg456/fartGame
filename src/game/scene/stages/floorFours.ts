// Her on all fours, him behind her, half sitting against something (the user, 2026-11-30: "on the all fours, it's wrong,
// she should be on all fours, and the guy behind ... look at the stills and at the teasers of the hide and seek, thats
// the all fours position ... replicate it, on a wall ... if on the rug, then, he's half seated on the couch, if on the
// kitchen, he's half seated on the wall"). The approved "kneel on all 4 farting" pose of the film's closet
// (tools/longFilms/hideAndSeekSet.ts intoCloset), without the closet: he half lies, half sits on the floor (clip.lie_back
// with clip.sit_cross_legged at RECLINE on the Base row: his trunk about 52 deg up, his face upright, his knees raised),
// his back against the couch's front (the rug: his head over the seat) or the back of his head on the wall (the kitchen);
// she is in front of him, facing away (toward his feet), on all fours: kneeling on a frame on his spine_01 whose up is
// the world's, her hips raised to his face, the Fit layer's 'crouching' legs (feet flat under her hips beside his), her
// hands on his raised knees. Until then he lay flat and she knelt over his face.
// The pair's own frame (as the film's, local to it): +X toward his feet, +Y up, +Z the cameras' side; his head end is at
// −X. Measured with tools/foursProbe.ts. Lenses: the film's six angles the user picked, and the room's wide ones.
import { limbsOf } from '../../../animation/limbs.ts';
import { DEFAULT_POLISH } from '../../../animation/polish/settings.ts';
import { type Attachment, createAttachment } from '../../../interaction/attachment/model.ts';
import { DEFAULT_FIT } from '../../../interaction/fit/layer.ts';
import type { CameraEntity, CharacterEntity, Vec3 } from '../../../document/types.ts';
import { pose } from '../../../../tools/boxFilmBuilder.ts';
import { KNEEL, RECLINE } from '../../../../tools/longFilms/hideAndSeekSet.ts';
import { LongFilm } from '../../../../tools/longFilms/kit.ts';
import type { ShotSet } from '../../../../tools/longFilms/shots.ts';
import { floorLayBack } from '../../../../tools/partyFilm/attach.ts';
import type { HisLook } from '../../core/types.ts';
import { makeGirl, makeHim } from '../cast.ts';
import { settle } from './floor.ts';
import { povCamera } from './pov.ts';
import { cam16, type Stage, type StageInput } from './types.ts';

export type FoursPlaceId = 'rug' | 'kitchen';

export interface FoursPlace {
  id: FoursPlaceId;
  cell: 'living' | 'kitchen';
  /** The pair's origin on the floor, toward his feet, and the cameras' side (unit; feet x side points down). */
  origin: Vec3;
  feet: Vec3;
  side: Vec3;
  /** What is behind him: how far back (pair-local x) its surface is. */
  behind: { name: string; x: number };
  /** Pieces of this room taken away for the session. */
  clear: readonly string[];
  /** Where he stands in free roam after the session, facing (degrees), and her activity then. */
  after: { x: number; z: number; yaw: number };
  afterActivity: 'tv' | 'cook';
  lenses: Partial<Record<FoursLensRole, Partial<FoursLens>>>;
}

export type FoursLensRole = 'wide' | 'twoShot' | 'profileR' | 'profileL' | 'profileTight' | 'top' | 'overShoulder' | 'herFace';

export interface FoursLens {
  name: string;
  eye: Vec3;
  target: Vec3;
  mm: number;
}

export const FOURS_PLACES: Readonly<Record<FoursPlaceId, FoursPlace>> = {
  // In front of the couch (its front at z 2.06, facing the TV; the coffee table and its books pushed aside): his back on
  // its front edge, his head over the seat, his feet toward the TV; the cameras on the west side.
  rug: {
    id: 'rug', cell: 'living', origin: [-5.3, 0, 2.79], feet: [0, 0, 1], side: [-1, 0, 0], behind: { name: 'Couch', x: -0.73 },
    clear: ['Coffee table', 'Books'], after: { x: -4.3, z: 3.4, yaw: -90 }, afterActivity: 'tv', lenses: {},
  },
  // Against the kitchen's south wall (solid from the west wall to the opening at x -6), his feet toward the stove; the
  // cameras on the east side, where the floor is open south of the stools.
  kitchen: {
    id: 'kitchen', cell: 'kitchen', origin: [-6.9, 0, -1.705], feet: [0, 0, -1], side: [1, 0, 0], behind: { name: 'wall', x: -0.885 },
    clear: [], after: { x: -6.2, z: -1.4, yaw: 180 }, afterActivity: 'cook', lenses: {},
  },
};

export const foursPlace = (id: string | undefined): FoursPlace => FOURS_PLACES[id === 'kitchen' ? 'kitchen' : 'rug'];

const r4 = (v: number): number => Math.round(v * 10000) / 10000;

/** A point of the pair's frame in the world. */
export function foursAt(p: FoursPlace, [x, y, z]: Vec3): Vec3 {
  return [r4(p.origin[0] + x * p.feet[0] + z * p.side[0]), y, r4(p.origin[2] + x * p.feet[2] + z * p.side[2])];
}

/** The yaw (degrees, 0 = +Z) toward his feet: the way she faces. */
export const foursYaw = (p: FoursPlace): number => Math.round((Math.atan2(p.feet[0], p.feet[2]) * 180) / Math.PI);

/**
 * The fit (tools/foursProbe.ts): his lie point (pair-local x) and the offset that takes the sitting clip's root back, how
 * far his frame is pitched and lifted; her seat's height over his spine's frame and how far toward his feet (+); per body
 * type of his, how far he moves along (the recline's mix of two clips lands each body elsewhere) andher seat's height.
 */
export const FOURS = {
  // The weight of the sitting clip over the lying one (the film's 0.6: his trunk 52 deg up).
  recline: { w: RECLINE },
  him: { x: -0.2, z: 0.05, up: 0.054, back: -0.49, pitch: -1.5 },
  her: { y: 0.187, ahead: -0.088, pitch: 4 },
  // With these every body's back meets the couch's front edge and every head's back is 2 cm from the wall.
  along: { normal: 0, skinny: 0.265, built: -0.178, fit: 0.075 } as Record<HisLook['body'], number>,
  // How far he is lifted (his lowest skin on the floor).
  up: { normal: -0.014, skinny: 0.008, built: -0.042, fit: -0.022 } as Record<HisLook['body'], number>,
  seat: { normal: 0, skinny: -0.012, built: 0.02, fit: 0.005 } as Record<HisLook['body'], number>,
  // On the game's own baked bodies (measured in the browser: fuller than the probe's): his nose just clear of her shorts.
  ahead: { normal: 0.019, skinny: 0.017, built: 0.014, fit: 0.013 } as Record<HisLook['body'], number>,
};

/** The weight of the lying clip's arms over the mix: his arms along his trunk (the film's). */
const ARMS = 0.58;

/** Measured (pair-local): his face, her hips, her face, his knees. */
export const FOURS_AT = { face: [-0.63, 0.68, 0.035], hips: [-0.5, 0.72, 0.03], herFace: [0.18, 0.8, 0.03], knees: [0.0, 0.33, 0.06] } as const satisfies Record<string, Vec3>;

/**
 * The film's angles (hideAndSeekSet.ts closetCameras: the stills the user picked; 16 cm toward his feet, as the pair is
 * here), and the room's wider ones. None in front of her (the Bare camera rule: she faces his feet).
 */
export const FOURS_LENSES: Readonly<Record<FoursLensRole, FoursLens>> = {
  wide: { name: 'The two of them · wide', eye: [-0.7, 1.35, 1.85], target: [-0.22, 0.52, 0], mm: 24 },
  twoShot: { name: 'At her side', eye: [-0.18, 0.98, 1.02], target: [-0.3, 0.62, 0.02], mm: 24 },
  profileR: { name: 'His profile', eye: [-0.58, 1.0, 0.85], target: [-0.56, 0.68, 0.03], mm: 28 },
  profileL: { name: 'His profile, other side', eye: [-0.58, 1.0, -0.8], target: [-0.56, 0.68, 0.03], mm: 28 },
  profileTight: { name: 'His profile, closer', eye: [-0.79, 1.05, 0.75], target: [-0.56, 0.68, 0.03], mm: 28 },
  top: { name: 'From above', eye: [-0.16, 1.24, 0.7], target: [-0.5, 0.68, 0.03], mm: 20 },
  overShoulder: { name: 'Behind her, from above', eye: [-0.8, 1.3, 0.5], target: [-0.32, 0.62, 0.02], mm: 22 },
  herFace: { name: 'Her face, from the side', eye: [0.12, 1.0, 0.85], target: [0.16, 0.8, 0.03], mm: 35 },
};

/** The place's lenses in the world. */
export function foursLenses(p: FoursPlace): Record<FoursLensRole, FoursLens> {
  const out = {} as Record<FoursLensRole, FoursLens>;
  for (const [role, base] of Object.entries(FOURS_LENSES) as Array<[FoursLensRole, FoursLens]>) {
    const l = { ...base, ...p.lenses[role] };
    out[role] = { name: l.name, eye: foursAt(p, l.eye), target: foursAt(p, l.target), mm: l.mm };
  }
  return out;
}

/** Her seat's height for his body type. */
export const foursY = (body: HisLook['body']): number => r4(FOURS.her.y + (FOURS.seat[body] ?? 0));

/** His half lying, half sitting placement at a place. */
export function foursLie(p: FoursPlace, body: HisLook['body']): Attachment & { clipId: string } {
  const lie = floorLayBack(foursAt(p, [FOURS.him.x, 0, FOURS.him.z]), [...p.feet]);
  lie.offset = [0, r4(FOURS.him.up + (FOURS.up[body] ?? 0)), r4(2 * FOURS.recline.w + FOURS.him.back + (FOURS.along[body] ?? 0))];
  lie.rotationDeg = { ...lie.rotationDeg, pitch: FOURS.him.pitch };
  return lie;
}

/** Her seat on him: on all fours, her hips at his face, facing his feet. */
export function foursSeat(manId: string, body: HisLook['body']): Attachment & { clipId: string } {
  const seat = createAttachment({ type: 'character', id: manId }, 'kneel', { ...KNEEL, bone: 'spine_01' });
  seat.offset = [0, foursY(body), r4(FOURS.her.ahead + (FOURS.ahead[body] ?? 0))];
  seat.rotationDeg = { yaw: 0, pitch: FOURS.her.pitch, roll: 0 };
  return { ...seat, clipId: 'clip.all_fours' };
}

/** He half sits against the place's couch or wall from `from` to `to` (call `recline` last: see intoCloset). */
export function reclineHim(t: LongFilm, p: FoursPlace, man: CharacterEntity, body: HisLook['body'], from: number, length: number): { recline: () => void } {
  // No derived transition: the root blend of a lie-down slides him through what is behind him.
  man.polish = { ...DEFAULT_POLISH, ...man.polish, transitions: false };
  const lie = foursLie(p, body);
  const at = foursAt(p, [FOURS.him.x, 0, FOURS.him.z]);
  if (from < 0.05) {
    man.attachment = structuredClone(lie);
    man.pose.clipId = 'clip.lie_back';
    man.transform.position = [...at];
  }
  t.attachAt(man, from, lie, pose(at, foursYaw(p)), 'clip.lie_back');
  t.block(man, 'upper', 'clip.lie_back', from, length, { loop: true, weight: ARMS, blendIn: 0, blendOut: 0 });
  return { recline: () => void t.block(man, 'base', 'clip.sit_cross_legged', from, length, { loop: true, weight: FOURS.recline.w, blendIn: 0, blendOut: 0 }) };
}

/** Her on all fours on him from `from` (her feet flat under her hips beside him, her hands on his raised knees). */
export function foursHer(t: LongFilm, p: FoursPlace, her: CharacterEntity, man: CharacterEntity, body: HisLook['body'], from: number): void {
  her.polish = { ...DEFAULT_POLISH, ...her.polish, transitions: false };
  her.fit = { ...DEFAULT_FIT, ...her.fit, mode: 'crouching', arms: 'auto' };
  const seat = foursSeat(man.id, body);
  const stand = foursAt(p, [0.9, 0, 0]);
  if (from < 0.05) {
    her.attachment = structuredClone(seat);
    her.pose.clipId = 'clip.all_fours';
    her.transform.position = [...stand];
    her.transform.rotationDeg = [0, foursYaw(p), 0];
  }
  t.attachAt(her, from, seat, pose(stand, foursYaw(p)), 'clip.all_fours');
  t.keys(her.id, 'attachment.offset.y', [[from, foursY(body)]]);
  // Her hands on his raised knees, keyed (left to Auto they slid to his thighs on the skinny and the fit body).
  const limbs = limbsOf(her);
  const rest = (hand: 'l' | 'r') => ({ t: from, hand, target: { id: man.id, side: hand, part: `knee_${hand}` as const } });
  her.limbs = { ...limbs, rests: [...limbs.rests, rest('l'), rest('r')] };
}

/** What he answers, half sitting (the closet's: his face and his voice, sniffing first; the lying moves are for a man flat on his back). */
export function reclineReact(t: LongFilm, man: CharacterEntity): NonNullable<Stage['react']> {
  return (b, _event, answer) => {
    const at = b.t + LongFilm.reach(b) - 0.6;
    t.expression(man, 'expr_sniff', at, 1.1, 0.9);
    t.voice(man, 'sniff', at + 0.3, 0.6);
    const after = at + 1.2;
    if (answer === 'enjoy') {
      t.expression(man, 'expr_relief', after, 2.0, 0.8);
      t.voice(man, 'mmm', after + 0.3, 0.6);
    } else if (answer === 'gag' || answer === 'protest' || answer === 'tapout') {
      t.expression(man, answer === 'protest' ? 'expr_disgusted' : 'expr_stink_shut', after, answer === 'tapout' ? 3.4 : 2.6, 0.95);
      t.voice(man, answer === 'protest' ? 'disgust' : 'cough', after + 0.5, 0.6);
    } else if (answer === 'none') t.expression(man, 'expr_eyes_closed', after, 1.6, 0.6);
  };
}

/**
 * His view (the film's 'His view', the stills 04 and 05: over his head, down her back to her head): the lens 16 cm back
 * from his eyes and 19 cm up, inside his own head's outline; at his eyes themselves, 2 cm from her, it saw only denim.
 */
export function foursEyes(t: LongFilm, p: FoursPlace, man: CharacterEntity, her: CharacterEntity): CameraEntity {
  return povCamera(t, man, her, { eyes: foursAt(p, [...FOURS_AT.face]), offset: [r4(-0.16 * p.feet[0]), 0.19, r4(-0.16 * p.feet[2])], bone: 'spine_03', frame: [0, 0.1], mm: 18 });
}

export function floorFoursStage(o: StageInput): Stage {
  const t = o.t;
  const p = foursPlace(o.place);
  clearPlace(t, p);
  const man = makeHim(t, o.him, o.dress, 'session');
  const girls = o.girls.map((g) => makeGirl(t, g, o.dress, 'session'));
  const her = girls[0]!;
  const body = o.him.body;
  const { recline } = reclineHim(t, p, man, body, 0, o.duration);
  foursHer(t, p, her, man, body, 0);
  t.riderY = foursY(body);
  girls.slice(1).forEach((g, i) => aside(t, p, g, i));
  t.expression(her, 'expr_smirk', 0.4, 3.0, 0.8);
  recline();
  const l = foursLenses(p);
  const cam = (k: FoursLensRole): CameraEntity => cam16(t, l[k].name, l[k].eye, l[k].target, l[k].mm);
  const tight = cam('profileTight');
  const profileR = cam('profileR');
  const top = cam('top');
  const shots: ShotSet = {
    wide: cam('wide'), twoShot: cam('twoShot'), profileR, profileL: cam('profileL'), profileTight: tight, face: tight, front: top, top,
    herFace: cam('herFace'), overShoulder: cam('overShoulder'), low: profileR,
  };
  const settled = new Set<string>();
  return {
    man, girls, guys: [], shots, opening: shots.wide, pov: foursEyes(t, p, man, her), posture: 'lying', rider: her, riderY: foursY(body),
    focus: foursAt(p, [...FOURS_AT.face]), after: { ...p.after }, afterActivity: p.afterActivity,
    bare: [{ at: foursAt(p, [...FOURS_AT.hips]), facing: [...p.feet], shoulderY: 0.95 }],
    settle: (from) => settle(t.doc, her, man, foursY(body), from, settled),
    react: reclineReact(t, man),
  };
}

/** Takes the place's pieces away (the coffee table and its books). */
export function clearPlace(t: LongFilm, p: FoursPlace): void {
  for (const name of p.clear) {
    const piece = t.doc.order.map((id) => t.doc.entities[id]).find((e) => e?.kind === 'prop' && e.name === name && e.cellId === p.cell);
    if (piece) t.removePiece(piece.name);
  }
}

/** Another girl stands past his feet (the lean session has one girl here). */
function aside(t: LongFilm, p: FoursPlace, g: CharacterEntity, slot: number): void {
  const spot = foursAt(p, [1.2, 0, -0.5 - slot * 0.6]);
  g.attachment = null;
  g.transform.position = [...spot];
  g.transform.rotationDeg = [0, foursYaw(p) + 180, 0];
  g.pose.clipId = 'clip.idle_breathing';
  t.place(g, 0, spot, foursYaw(p) + 180);
}
