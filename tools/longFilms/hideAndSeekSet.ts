// "Hide and seek: the closet", the set (follow-up #62; the film is tools/longFilms/hideAndSeek.ts): where the tight
// closet stands, how the two lie and crouch in it, the closet's cameras and the dim light.
//
// The closet (prop.hide_closet, 1.625 x 1.7 x 1.25 m inside, a crawl-in cupboard) stands against the bedroom's east
// wall, open toward the room; its front wall with the doorway (1.1 x 0.75 m) is its own prop (prop.hide_closet_front),
// hidden while a camera at it is on air (a set's removable wall). Closet-local +X is the long axis (the head end at -X,
// world north), +Z the front; the local frame is the pair's: they lie on its mid-line, the head end 1.025 m behind the
// origin, the foot end 0.6 m in front of it (half a metre past her face), the prop's own centre at CLOSET_CENTRE.
// Follow-up #65 ("from the OUTSIDE, the closet has to look smaller, from the INSIDE, the current size is good"): a film
// set's trick: seen from the room it is another, smaller prop (prop.hide_closet_outside, 1.55 x 1.4 x 0.95 m, its back
// on the same wall, round the pair), shown only while a room camera is on air; the big one only while a closet camera
// is (closetSet in hideAndSeek.ts). The farts fill the small one (its volume holds the gas), so no haze shows outside it
// from the room.
//
// Follow-up #65 ("the angles are not good besides the from above ... make them all from slightly above, maybe make the
// closet wider so that you can move the camera further without getting over the walls ... avoid the too close up
// shots ... record horizontally ... add another shot: the guy's view, so it shows her from behind, with the stream of
// stink rising after the farts"): the closet went from 2.05 x 1.0 x 0.975 to 2.4 x 1.7 x 1.25 m (deeper both sides of
// the pair, longer past his feet, taller), every camera looks down on them from 15 to 25 deg at 0.6 to 1.3 m, the film
// is 16:9, and 'His view' looks over his head down her back.
//
// Follow-up #64, asked for in chat over several rounds: "she has to be on all 4 and the guy behind half lay half sit,
// with the face directly between the cheeks"; "the girl hips noclip the guy's hair"; "the closet is far too large ...
// they both have to barely fit"; "his face is not INSIDE her but very close"; "the guy face is floating: the back of the
// head of the guy has to be in the back of the closet"; "the girl needs more bent knees, ... it should be the toes and
// the hips [in the same line]". Until then she sat upright on his trunk, her feet on his chest, her hips through his
// hair, and he was raised 12 to 38 deg with nothing under his head.
//
// HIM, HALF LYING, HALF SITTING. On a 'lay-back' frame on the closet floor with `clip.lie_back` and a Base block of
// `clip.sit_cross_legged` at weight RECLINE (0.6: his trunk 52 deg up, the back of his head against the head-end wall,
// his face upright, 19 deg off vertical, looking into her; his knees up). The sitting clip's root sits 2 m behind the
// lying one's, so the attachment's offset takes RECLINE x 2 m back. He is 1.84 m here (body height 1.04 instead of the
// preset's 1.11, 1.97 m). An Upper block of `clip.lie_back` (ARMS) keeps his arms along his trunk.
//
// HER, BENT OVER HIM. She kneels ('kneel', `clip.all_fours`) on a frame on his spine_01 whose up is the world's up and
// whose forward is his feet (measured on his posed spine), raised so her hips are at his face; the Fit layer's
// 'crouching' mode puts her feet flat on the floor under her hips beside his legs, her knees bent forward (not splayed),
// and her hands rest on his raised knees (her arms on Auto). No forward tilt: tilting her swung her hips off his face
// and her feet back.
//
// MEASURED (node pose runtime, tools/poseAudit, on the skin; closet-local): his nose about 2 cm from her skin, none of
// his hair in her, her legs barely touching him, her back just under the roof (0.95 m inside).
import { DEFAULT_POLISH } from '../../src/animation/polish/settings.ts';
import { createLight } from '../../src/document/factory.ts';
import { DEFAULT_FIT } from '../../src/interaction/fit/layer.ts';
import { createAttachment } from '../../src/interaction/attachment/model.ts';
import type { CameraEntity, CharacterEntity, LightEntity, PropEntity, Vec3 } from '../../src/document/types.ts';
import { pose } from '../boxFilmBuilder.ts';
import { cutEnd, cutStart } from '../partyFilm/builder.ts';
import { lookRotation, round } from '../templateBuilder.ts';
import type { LongFilm } from './kit.ts';
import type { ShotSet } from './shots.ts';

/** The pair's frame in the bedroom (yaw −90: closet-local +Z is world −X, local +X is world +Z); the closet's back is on the east wall (x 4.68). */
export const CLOSET: Vec3 = [3.81, 0, 3.3];
export const CLOSET_YAW = -90;
export const toWorld = (p: Vec3): Vec3 => [round(CLOSET[0] - p[2]), p[1], round(CLOSET[2] + p[0])];
/** Where the closet prop's centre and its front wall stand (closet-local): 0.175 m toward the foot end, the front 0.85 m out. */
export const CLOSET_CENTRE: Vec3 = [-0.2125, 0, 0];
export const CLOSET_FRONT: Vec3 = [-0.2125, 0, 0.8375];
/** The small closet seen from the room (closet-local): its back on the east wall, round the pair. */
export const SHELL_CENTRE: Vec3 = [-0.2125, 0, -0.17];

/** The weight of the sitting clip over the lying one: 0.6 raises his trunk 52 deg (half lying, half sitting). */
export const RECLINE = 0.6;
/** His body height here (the preset's is 1.11: 1.97 m did not fit the closet with her shins behind his head). */
export const HIS_HEIGHT = 1.04;
/**
 * His frame on the closet floor and the offset that takes it back to where he lies: the frame point sits where the film
 * checks (tools/repetitionProfile.ts, tools/cameraCheck.ts) expect a lying man's pelvis, 0.55 m along from his face and
 * 0.24 m under it, so they find his head where it is; the offset takes that and the sitting clip's root back. In the
 * closet prop's own frame (CLOSET_CENTRE off the pair's).
 */
const HIS_FRAME: Vec3 = [round(-0.2 - CLOSET_CENTRE[0]), 0.45, 0.05];
const HIS_OFFSET: Vec3 = [0, -0.396, round(2 * RECLINE - 0.49)];
/** His frame pitched so his heels come up to the closet floor (degrees). */
const HIS_PITCH = -1.5;
/** Her kneeling frame on his spine_01 (bone space; measured: up is the world's up, forward his feet, the point on the floor 11.5 cm past his nose). */
export const KNEEL = { position: [0.0207, -0.0168, -0.1044] as Vec3, normal: [-0.0876, 0.77144, 0.63029] as Vec3, forward: [0.07981, -0.62519, 0.77635] as Vec3 };
/** Her seat raised 28 cm so her hips are at his face (his nose 2 to 3 cm from her), and level. */
export const RIDER_Y = 0.28;
export const RIDER_PITCH = 0;
/** The weight of the lying clip's arms over the mix: his arms along his trunk. */
const ARMS = 0.58;

/** Measured (closet-local → world): his face, her hips, her face, his right hand on the floor, her front seen from his feet. */
export const FACE = toWorld([-0.79, 0.7, 0.035]);
export const HIPS = toWorld([-0.65, 0.7, 0.03]);
export const HER_FACE = toWorld([0.0, 0.62, 0.03]);
export const HIS_HAND = toWorld([-0.35, 0.08, 0.3]);

/**
 * The two in the closet from the cut at `from` to the cut at `to` (they stand free again there). Call `recline` last,
 * once his Upper and Head blocks are laid: with the sitting clip on his Base row the builder's body check reads him as
 * sitting and reports every lying arm clip.
 */
export function intoCloset(t: LongFilm, closet: PropEntity, man: CharacterEntity, woman: CharacterEntity, from: number, to: number, fallback: readonly [Vec3, Vec3]): { recline: () => void } {
  const lie = createAttachment({ type: 'object', id: closet.id }, 'lay-back', { position: HIS_FRAME, normal: [0, 1, 0], forward: [1, 0, 0] });
  lie.offset = [...HIS_OFFSET];
  lie.rotationDeg = { ...lie.rotationDeg, pitch: HIS_PITCH };
  // No derived transitions for the two: both changes of place are under a cut, and the root blend of a lie-down or a
  // get-up (src/viewport/polish/transitionRoot.ts) slid them through the closet's front wall and the floor for a second.
  for (const c of [man, woman]) c.polish = { ...DEFAULT_POLISH, ...c.polish, transitions: false };
  // Bent over him: her feet flat under her hips, her knees bent forward (the Fit layer's crouching mode), her hands on
  // his raised knees (arms on Auto: a rider's resting hands go onto the man under her).
  woman.fit = { ...DEFAULT_FIT, ...woman.fit, mode: 'crouching', arms: 'auto' };
  man.body = { ...man.body, height: HIS_HEIGHT };
  t.attachAt(man, from, { ...lie, clipId: 'clip.lie_back' }, pose(fallback[0], 90), 'clip.lie_back');
  t.block(man, 'upper', 'clip.lie_back', cutStart(from), cutEnd(to) - cutStart(from), { loop: true, weight: ARMS, blendIn: 0, blendOut: 0 });
  const seat = createAttachment({ type: 'character', id: man.id }, 'kneel', { ...KNEEL, bone: 'spine_01' });
  seat.offset = [0, RIDER_Y, 0];
  seat.rotationDeg = { yaw: 0, pitch: RIDER_PITCH, roll: 0 };
  t.riderY = RIDER_Y;
  t.attachAt(woman, from, { ...seat, clipId: 'clip.all_fours' }, pose(fallback[1], 90), 'clip.all_fours');
  t.cutTo(woman, from, 'clip.all_fours');
  t.keys(woman.id, 'attachment.offset.y', [[from, RIDER_Y]]);
  t.keys(woman.id, 'attachment.rotation.pitch', [[from, RIDER_PITCH]]);
  return {
    recline: () => {
      if (RECLINE > 0) t.block(man, 'base', 'clip.sit_cross_legged', cutStart(from), cutEnd(to) - cutStart(from), { loop: true, weight: RECLINE, blendIn: 0, blendOut: 0 });
    },
  };
}

export interface ClosetCameras {
  shots: ShotSet;
  /** From inside over his knees, out through the doorway into the room (the seeker's legs). */
  out: CameraEntity;
  /** The whole interior from the foot end, under the roof (the haze building). */
  haze: CameraEntity;
  /** The rear corner over his head: her hips on his face. */
  corner: CameraEntity;
  /** A copy of the closer profile for the held push-in at the near miss. */
  held: CameraEntity;
  /** His hand on the floor: not one of the kit's inserts (his hand is mostly still); the film cuts it in at his arm answers. */
  hand: CameraEntity;
  /** Her whole front from his foot end, over his knees. */
  fromFeet: CameraEntity;
  /** Follow-up #65: his view, over his head down her back (the stink rising off her after a fart). */
  pov: CameraEntity;
  /** Follow-up #65: her face from her side, slightly above (her hand on her nose reads in profile). */
  herSide: CameraEntity;
  /** Every camera that looks into the closet (their exposure is set). */
  all: CameraEntity[];
  /** The cameras inside the closet (the big closet is shown while one is on air, the small one hidden). */
  inside: CameraEntity[];
  /** Those of them at the closet's front: its front wall is hidden while one is on air. */
  atFront: CameraEntity[];
}

/**
 * The closet cameras' exposure (EV over the night preset). Follow-up #64 ("the closet still has lighting inside"): a
 * 2.6 stops under the night preset instead of 0.7 over (a stop under still read as an evenly lit closet in the stills),
 * so the inside is dark and only the strip through the doorway lights his face and her hips.
 */
const CLOSET_EV = -2.6;

/**
 * The closet's cameras (world). He lies along world Z, so a line through his face along world X is at 90° to his body:
 * the doorway side shows his right profile, the back wall his left. Follow-up #65: all inside the closet (inside
 * 2.35 x 1.65 x 1.225 m), every one looking down on the two from slightly above (15 to 25 deg), none closer than about
 * 0.6 m; 16:9 (the film is horizontal).
 */
export function closetCameras(t: LongFilm): ClosetCameras {
  // Follow-up #65 ("the camera doesn't have to move much between scenes, it needs the camera angle of 1, 3, 4, 6, 8,
  // 10"): the closet is filmed from these six angles only (the stills the user picked) and every other role the kit or
  // the film asks for is one of them: her face from the side (01), his profile (03), his view (04), from above (06),
  // the three-quarter beside his head (08) and his profile from the wall side (10); the near miss's push-in is a copy
  // of 08. The room keeps its own cameras ('The closet from the room' and the search's).
  const cam = (n: string, eye: Vec3, target: Vec3, mm: number): CameraEntity => t.shotCamera(n, eye, target, mm);
  const at = (p: Vec3): Vec3 => toWorld(p);
  // His face and her bottom on it, a little toward her hips: what the profiles frame.
  const pair = at([-0.74, 0.68, 0.03]);
  const closer: readonly [Vec3, Vec3, number] = [at([-0.95, 1.05, 0.72]), pair, 28];
  const herSide = cam('Her face, from the side', at([0.02, 0.95, 0.72]), HER_FACE, 35);
  const profileR = cam('His profile', at([-0.74, 1.0, 0.8]), pair, 28);
  const pov = cam('His view', at([-0.985, 0.9, 0.03]), at([-0.3, 0.76, 0.03]), 18);
  const top = cam('From above', at([-0.25, 1.19, 0.62]), HIPS, 20);
  const threeQuarter = cam('His profile, closer', ...closer);
  const wall = cam('His profile, wall side', at([-0.74, 1.0, -0.78]), pair, 28);
  const held = cam('His profile, held', ...closer);
  const shots: ShotSet = {
    wide: cam('The closet from the room', [1.6, 1.25, 3.9], [2.75, 0.9, 3.0], 24),
    face: threeQuarter, front: top, profileR, profileL: wall, profileTight: threeQuarter, top, herFace: herSide,
    low: pov, twoShot: profileR, overShoulder: top, inserts: [pov],
  };
  const all = [...Object.values(shots).flat(), held].filter((c, i, list) => list.indexOf(c) === i);
  for (const c of all) t.exposure(c, [[0, CLOSET_EV]]);
  // The front wall is hidden only for the cameras that stand at it (local z over 0.55); from deeper inside the closet
  // its inner side and doorway are seen, not the bedroom behind it.
  const inside = all.filter((c) => c !== shots.wide);
  const atFront = inside.filter((c) => CLOSET[0] - c.transform.position[0] > 0.55);
  return { shots, out: wall, haze: top, corner: wall, held, hand: profileR, fromFeet: top, pov, herSide, all, inside, atFront };
}

export interface DimLight {
  /** The thin strip of light that falls in through the doorway. */
  strip: LightEntity;
  /** The bathroom's ceiling light (off until the seeker flicks it on). */
  bathroom: LightEntity;
  /** The bedroom's ceiling light: off, at six tenths when the seeker switches it on for the ending. */
  ceiling: LightEntity;
}

/**
 * Very little light (follow-up #62): the bedroom's ceiling light is off until the ending (the seeker switches it on as
 * she comes in to call them out, so the burst-out and the cloud are seen), its left lamp for the whole film, the right
 * bedside lamp glows at a sixth, the bedroom's window fill at half; the closet gets one narrow warm spot standing for
 * the lamp's light falling in through the doorway across his face and her hips (no shadow, a moderate intensity: HDR
 * stays bounded). The other rooms keep the night preset, so the search scenes contrast with the dark bedroom.
 */
export function dimLight(t: LongFilm): DimLight {
  t.presetLights();
  const ceiling = t.practicalOf(t.piece('Ceiling light (main bedroom)'));
  ceiling.on = false;
  // At six tenths: the bedroom's and the closet's cameras expose half a stop and more over the preset.
  ceiling.intensity = round(ceiling.intensity * 0.6, 3);
  t.practicalOf(t.piece('Lamp (left)')).on = false;
  const lamp = t.practicalOf(t.piece('Lamp (right)'));
  lamp.intensity = round(lamp.intensity * 0.16, 3);
  // The bedroom's windows are in its south wall (z 5.3): their fill lights sit there.
  for (const l of t.lights()) {
    const [x, , zz] = l.transform.position;
    if (l.presetSlot === 'window' && x > -1.5 && x < 4.7 && zz > 4.6) l.intensity = round(l.intensity * 0.5, 3);
  }
  const eye: Vec3 = [2.6, 0.6, 2.3];
  const strip: LightEntity = { ...createLight(t.id(), 'spot', 'Light through the closet doorway', eye, lookRotation(eye, [FACE[0], 0.66, FACE[2] + 0.06])), intensity: 20, castShadow: false, size: 0.05 };
  strip.color = { mode: 'kelvin', kelvin: 3000 };
  strip.spot = { angleDeg: 9, penumbra: 0.6 };
  t.doc.entities[strip.id] = strip;
  t.doc.order.push(strip.id);
  return { strip, bathroom: t.practicalOf(t.piece('Ceiling light (bathroom)')), ceiling };
}
