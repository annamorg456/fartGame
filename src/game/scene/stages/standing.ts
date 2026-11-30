// The hip sniff (docs/GAME_PLAN.md §5 "A passing fart … Hip sniff (standing)"; the films' standing hips-back pose,
// "Game night" S2): in the living room's open floor she stands with her hips back (clip.stand_hips_back), facing the
// window; he kneels close behind her, his face at her hips. A passing fart that turns into a session plays here too. Cameras
// from her sides and from behind her; her face head-and-shoulders from in front.
import type { CameraEntity, CharacterEntity, Vec3 } from '../../../document/types.ts';
import { pose } from '../../../../tools/boxFilmBuilder.ts';
import { floorKneel } from '../../../../tools/partyFilm/attach.ts';
import type { ShotSet } from '../../../../tools/longFilms/shots.ts';
import { makeGirl, makeHim } from '../cast.ts';
import { aimPov, povCamera } from './pov.ts';
import { cam16, cur, type Stage, type StageInput } from './types.ts';

/** Her spot (facing +Z, the south window). */
const HER: Vec3 = [-3.3, 0, 3.6];
/**
 * E3A: the Sniff's own kneel (clip.kneel_sniff), as close behind her (clip.kneel half a metre back left his nose 40 to
 * 50 cm from her: tools/seatedProbe.ts --position hip_sniff), per his body.
 */
const HIS_CLIP = 'clip.kneel_sniff';
export const KNEEL_BACK: Readonly<Record<StageInput['him']['body'], number>> = { normal: 0.22, skinny: 0.22, built: 0.21, fit: 0.21 };
/** The height he looks at (m). */
const LOOK_Y = 1.2;
const WAIT: Vec3 = [-2.35, 0, 2.6];

export function standingStage(o: StageInput): Stage {
  const t = o.t;
  for (const name of ['Side table', 'Vase']) t.removePiece(name);
  const man = makeHim(t, o.him, o.dress, 'session');
  const girls = o.girls.map((g) => makeGirl(t, g, o.dress, 'session'));
  const knees: Vec3 = [HER[0], 0, Math.round((HER[2] - KNEEL_BACK[o.him.body]) * 1000) / 1000];
  const kneel = floorKneel(knees, [0, 0, 1], HIS_CLIP);
  man.attachment = structuredClone(kneel);
  man.pose.clipId = HIS_CLIP;
  man.transform.position = [...knees];
  t.attachAt(man, 0, kneel, pose(knees, 0), HIS_CLIP);
  t.lookAt(man, [HER[0], LOOK_Y, HER[2]]);
  const standThere = (her: CharacterEntity, at: number): void => {
    if (at < 0.05) {
      her.attachment = null;
      her.transform.position = [...HER];
      her.transform.rotationDeg = [0, 0, 0];
      her.pose.clipId = 'clip.stand_hips_back';
    }
    t.attachAt(her, at, null, pose(HER, 0), 'clip.stand_hips_back');
    t.place(her, at, HER, 0);
    t.lookAt(cur(t, her), [-3.3, 1.5, 6.5]);
  };
  const wait = (her: CharacterEntity, slot: number, at: number): void => {
    const spot: Vec3 = [WAIT[0] + slot * 0.6, 0, WAIT[2] - slot * 0.3];
    if (at < 0.05) {
      her.attachment = null;
      her.transform.position = [...spot];
      her.transform.rotationDeg = [0, -120, 0];
      her.pose.clipId = 'clip.idle_breathing';
    }
    t.attachAt(her, at, null, pose(spot, -120), 'clip.idle_breathing');
    t.place(her, at, spot, -120);
  };
  standThere(girls[0]!, 0);
  girls.slice(1).forEach((g, i) => wait(g, i, 0));
  t.expression(girls[0]!, 'expr_smirk', 0.4, 2.2, 0.8);
  const cam = (n: string, eye: Vec3, target: Vec3, mm: number): CameraEntity => cam16(t, n, eye, target, mm);
  const shots: ShotSet = {
    wide: cam('The two of them · wide', [-1.75, 1.6, 2.3], [-3.3, 0.8, 3.3], 22),
    face: cam('His face at her hips', [-2.4, 1.0, 3.4], [-3.3, 0.95, 3.38], 36),
    profileL: cam('His side profile', [-2.62, 1.0, 3.4], [-3.3, 0.95, 3.4], 42),
    profileR: cam('His side profile, west', [-3.98, 1.0, 3.4], [-3.3, 0.95, 3.4], 42),
    front: cam('Her from the side', [-2.0, 1.15, 3.5], [-3.3, 0.95, 3.5], 30),
    overShoulder: cam('Behind him', [-3.45, 1.45, 2.2], [-3.3, 0.9, 3.4], 28),
    // Her face from in front, at her bent head's height (hips back, she leans over: aimed at 1.5 m the lens saw the top of
    // her head from 35 cm), tracking her eyes so the smirk reads.
    herFace: cam('Her face, from in front', [-2.8, 1.2, 4.85], [-3.3, 1.18, 3.95], 42),
    twoShot: cam('Side on', [-1.6, 1.0, 3.3], [-3.3, 0.85, 3.3], 26),
    feet: cam('From behind, low', [-3.1, 0.45, 1.75], [-3.3, 0.8, 3.4], 26),
  };
  shots.herFace!.lookAt = { targetId: girls[0]!.id, frame: [0, 0.2] };
  let current: CharacterEntity = girls[0]!;
  // His eyes are at her hips (a lens there would be in her shorts): a hand behind and over them, at the small of her back
  // (E3Z: it looked up past them at the back of her head).
  const pov = povCamera(t, man, girls[0]!, { eyes: [HER[0], 0.95, knees[2] + 0.1], offset: [0, 0.14, -0.24], bone: 'spine_01', mm: 16 });
  return {
    man, girls, guys: [], shots, opening: shots.wide, pov, posture: 'sitting', rider: null, riderY: 0,
    focus: [HER[0], 0.95, knees[2] + 0.1], after: { x: -2.6, z: 2.9, yaw: -90 }, afterActivity: 'tv',
    bare: [{ at: [HER[0], 0.9, HER[2]], facing: [0, 0, 1], shoulderY: 1.3 }],
    swap: (g, at) => {
      if (g === current) return;
      wait(current, Math.max(0, girls.indexOf(current) - 1), at);
      standThere(g, at);
      aimPov(t, pov, g);
      const face = cur(t, shots.herFace!);
      if (face.lookAt) face.lookAt = { ...face.lookAt, targetId: g.id };
      current = g;
    },
  };
}
