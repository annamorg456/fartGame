// The gas mask with the hose, the finale ("Game night" S7, tools/partyFilm/act7MaskTurns.ts, measured there): he sits on
// the bed's south edge, wrists tied in front, the gas mask on his face from the first frame; the hose's free end on the
// hips of the girl whose turn it is: she stands in front of him with her back to him, bent with her hips back; her farts
// go up the see-through hose into the mask (about 1.7 s later). A turn: she steps aside, the next one steps in, the hose
// moves to her hips. No arm moves for him (tied). Cameras from his sides, from over the bed behind him (behind her
// too), her face head-and-shoulders: never in front of her.
import type { CameraEntity, CharacterEntity, Vec3 } from '../../../document/types.ts';
import { hipsTarget } from '../../../interaction/pranks/gasMask/model.ts';
import { pose } from '../../../../tools/boxFilmBuilder.ts';
import type { ShotSet } from '../../../../tools/longFilms/shots.ts';
import { makeGirl, makeHim } from '../cast.ts';
import { aimPov, povCamera } from './pov.ts';
import { cam16, cur, type Stage, type StageInput } from './types.ts';

/** His face on the bed edge, the free spot in front of the edge, where she stands bent (facing south), where one waits. */
const FACE: Vec3 = [-0.08, 1.18, 3.93];
const EDGE_FREE: Vec3 = [-0.07, 0, 4.12];
const SPOT: Vec3 = [-0.05, 0, 4.36];
const WAIT: Vec3 = [1.15, 0, 4.0];
const TIED = 'clip.tied_wrists_front';

export function gasMaskStage(o: StageInput): Stage {
  const t = o.t;
  const man = makeHim(t, o.him, o.dress, 'session');
  const girls = o.girls.map((g) => makeGirl(t, g, o.dress, 'session'));
  const edge = t.seatOn('Bed', 'edge_right', 'clip.sit_bed_edge');
  man.attachment = structuredClone(edge);
  man.pose.clipId = 'clip.sit_bed_edge';
  t.attachAt(man, 0, edge, pose(EDGE_FREE, 0), 'clip.sit_bed_edge');
  t.block(man, 'upper', TIED, 0, o.duration, { loop: true, blendIn: 0, blendOut: 0 });
  // On his face from the first frame; the hose end on her hips.
  const { end } = t.gasMask(man, [FACE[0], FACE[1], FACE[2] + 0.12], [0, 0, 0], { onAt: 0.05, hoseLength: 1.5, speed: 1.1 });
  const bendThere = (her: CharacterEntity, at: number): void => {
    if (at < 0.05) {
      her.attachment = null;
      her.transform.position = [...SPOT];
      her.transform.rotationDeg = [0, 0, 0];
      her.pose.clipId = 'clip.stand_hips_back';
    }
    t.attachAt(her, at, null, pose(SPOT, 0), 'clip.stand_hips_back');
    t.place(her, at, SPOT, 0);
    t.hoseKey(cur(t, end), Math.max(0.02, at), hipsTarget(her.id));
    t.lookAt(cur(t, her), [-0.05, 1.0, 5.3]);
  };
  const wait = (her: CharacterEntity, slot: number, at: number): void => {
    const spot: Vec3 = [WAIT[0] + slot * 0.55, 0, WAIT[2]];
    if (at < 0.05) {
      her.attachment = null;
      her.transform.position = [...spot];
      her.transform.rotationDeg = [0, -110, 0];
      her.pose.clipId = 'clip.idle_breathing';
    }
    t.attachAt(her, at, null, pose(spot, -110), 'clip.idle_breathing');
    t.place(her, at, spot, -110);
  };
  bendThere(girls[0]!, 0);
  girls.slice(1).forEach((g, i) => wait(g, i, 0));
  t.expression(girls[0]!, 'expr_smirk', 0.4, 2.4, 0.85);
  const cam = (n: string, eye: Vec3, target: Vec3, mm: number): CameraEntity => cam16(t, n, eye, target, mm);
  const bentHead: Vec3 = [SPOT[0], 1.2, SPOT[2] + 0.3];
  const shots: ShotSet = {
    wide: cam('The mask · from over the bed', [-0.3, 1.8, 3.0], [0.0, 1.0, 4.4], 24),
    profileL: cam('His windows', [0.68, 1.22, FACE[2]], [FACE[0], FACE[1] + 0.02, FACE[2]], 40),
    face: cam('The mask on his face', [1.25, 1.45, 4.35], [0.0, 1.3, 4.1], 30),
    front: cam('The hose', [1.25, 1.4, 3.45], [-0.05, 1.0, 4.2], 35),
    herFace: cam('Her face', [1.6, 1.4, 4.5], bentHead, 45),
    twoShot: cam('Side on', [1.55, 1.25, 4.05], [-0.05, 1.0, 4.15], 26),
    top: cam('From above, behind her', [0.3, 2.2, 3.7], [-0.05, 1.0, 4.15], 24),
  };
  let current: CharacterEntity = girls[0]!;
  // His eyes' height, just out of the mask's windows (a lens at his eyes sees the mask's dark inside): down at her
  // bottom, the hose on it and her back.
  const pov = povCamera(t, man, girls[0]!, { eyes: FACE, offset: [0, 0.02, 0.1], bone: 'spine_01', mm: 17 });
  return {
    man, girls, guys: [], shots, opening: shots.wide, pov, posture: 'sitting', rider: null, riderY: 0,
    focus: FACE, after: { x: 0.9, z: 4.0, yaw: -90 }, afterActivity: 'bed_phone',
    bare: [{ at: [SPOT[0], 0.9, SPOT[2]], facing: [0, 0, 1], shoulderY: 1.2 }],
    // No arm moves while his wrists are tied.
    settle: () => {
      const layers = t.doc.timeline.tracks[man.id]?.layers;
      if (!layers) return;
      if (layers.upper) layers.upper = layers.upper.filter((b) => b.clipId === TIED || b.clipId.startsWith('clip.shake') || b.clipId.startsWith('clip.nod'));
      if (layers.additive) layers.additive = layers.additive.filter((b) => !/cover_nose|wave|fist|tap_out|scratch|drum/.test(b.clipId));
    },
    swap: (g, at) => {
      if (g === current) return;
      wait(current, Math.max(0, girls.indexOf(current) - 1), at);
      bendThere(g, at);
      aimPov(t, pov, g);
      current = g;
    },
  };
}
