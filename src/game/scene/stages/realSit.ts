// The real sit ("Face-sit challenge", tools/longFilms/faceSitChallengeSet.ts, measured there): she sits on his face the
// way she would sit on a seat, her whole weight on it, her thighs forward, her feet flat on the floor (the seated leg
// fit, 'feet-down'), her back upright, facing away from the furniture. Two places: movie night on the couch (couch_sit:
// he lies on the couch, his head on the seat near its west end, she faces the TV) and the bed (real_sit: he lies across
// the bed at 35°, his head at the north edge, she sits on the edge facing north). She is bare below with Bare, so the
// lenses are beside her, behind her (over the couch's back, over the bed) or above; her face head-and-shoulders only.
// Every seat change is under a cut (no derived transitions: their root blend would turn her on camera).
import type { CameraEntity, CharacterEntity, Vec3 } from '../../../document/types.ts';
import { DEFAULT_POLISH } from '../../../animation/polish/settings.ts';
import { createAttachment } from '../../../interaction/attachment/model.ts';
import { pose } from '../../../../tools/boxFilmBuilder.ts';
import { faceSit } from '../../../../tools/partyFilm/attach.ts';
import type { ShotSet } from '../../../../tools/longFilms/shots.ts';
import { makeGirl, makeHim } from '../cast.ts';
import { settle } from './floor.ts';
import { aimPov, povCamera } from './pov.ts';
import { cam16, type Stage, type StageInput } from './types.ts';

interface Place {
  piece: 'Couch' | 'Bed';
  /** His lying frame in the piece's space (the pelvis), and the way his feet point. */
  lie: { at: Vec3; forward: Vec3 };
  /** His face (world). */
  face: Vec3;
  lift: number;
  /** Where she stands up to (her back to the piece) and where the next one waits. */
  aside: Vec3;
  wait: Vec3;
  cameras: (t: StageInput['t']) => ShotSet;
  /** His eyes: where the lens rides from them: 17 cm behind her (her seat covers them), at their height. */
  pov: Vec3;
  after: { x: number; z: number; yaw: number };
}

const cam = (t: StageInput['t'], n: string, eye: Vec3, target: Vec3, mm: number): CameraEntity => cam16(t, n, eye, target, mm);

const COUCH: Place = {
  piece: 'Couch', lie: { at: [0.05, 0.45, 0.2], forward: [1, 0, 0] }, face: [-5.8, 0.6, 1.8], lift: -0.02,
  aside: [-6.3, 0, 2.7], wait: [-6.95, 0, 2.45], after: { x: -3.6, z: 2.6, yaw: -90 }, pov: [0, 0.06, -0.17],
  // She faces +Z (the TV): the lenses east and west of her, behind the couch, above.
  cameras: (t) => ({
    wide: cam(t, 'Movie night · wide, from the east', [-3.2, 1.6, 2.1], [-5.4, 0.7, 1.75], 22),
    // Behind and beside him over the couch's back (a side profile from the front would look between her knees).
    profileL: cam(t, 'His face, over the couch back', [-6.2, 1.36, 1.08], [-5.8, 0.68, 1.8], 40),
    face: cam(t, 'His face, from behind the couch', [-5.75, 1.45, 0.95], [-5.8, 0.62, 1.8], 32),
    front: cam(t, 'Her, from the side', [-7.05, 1.15, 2.0], [-5.8, 0.95, 1.85], 30),
    herFace: cam(t, 'Her face', [-5.75, 1.45, 2.9], [-5.8, 1.42, 1.85], 50),
    // W3: his legs from in front of the couch's east end (behind the side table its vase stood in the frame) and the
    // side-on from in front of the floor lamp (behind it the lamp hid the two of them): seated.test.ts.
    feet: cam(t, 'His legs', [-3.75, 0.85, 2.45], [-4.55, 0.55, 1.8], 35),
    twoShot: cam(t, 'Side on, west', [-7.15, 1.0, 2.25], [-5.6, 0.75, 1.8], 26),
    overShoulder: cam(t, 'Over her shoulder', [-5.95, 1.65, 1.15], [-5.8, 0.65, 1.95], 28),
    top: cam(t, 'From above', [-5.7, 2.3, 1.45], [-5.8, 0.6, 1.85], 24),
  }),
};

/** The bed's real sit (exported for tools/seatedProbe.ts --lift). E2B: lift 0 (probed with the bed's duvet hidden, as the
 * lean runtime plays it: his nose 0.9 to 2.5 cm from her for every body; at 0.06 it stayed 5 cm away). */
export const BED: Place = {
  piece: 'Bed', lie: { at: [0.5, 0.58, -0.1], forward: [-0.574, 0, 0.819] }, face: [-0.73, 0.72, 2.27], lift: 0,
  aside: [-0.2, 0, 1.45], wait: [1.3, 0, 1.6], after: { x: 1.1, z: 1.5, yaw: -90 }, pov: [0, 0.06, 0.17],
  // She faces −Z (north, the floor beside the bed): the lenses east and west of her, behind her over the bed, above.
  cameras: (t) => ({
    wide: cam(t, 'The bed · wide, from the east', [1.6, 1.6, 2.0], [-0.6, 0.75, 2.4], 22),
    profileL: cam(t, 'His side profile, west', [-1.33, 0.86, 2.3], [-0.73, 0.74, 2.27], 50),
    profileR: cam(t, 'His side profile, east', [-0.05, 0.86, 2.3], [-0.73, 0.74, 2.27], 50),
    face: cam(t, 'His face, from behind her', [-0.7, 1.55, 3.1], [-0.73, 0.74, 2.27], 30),
    herFace: cam(t, 'Her face', [-0.75, 1.6, 1.15], [-0.73, 1.55, 2.15], 50),
    front: cam(t, 'Her, from the side', [0.6, 1.2, 2.15], [-0.73, 0.95, 2.2], 30),
    feet: cam(t, 'His legs', [1.0, 1.0, 3.9], [0.2, 0.65, 2.9], 32),
    twoShot: cam(t, 'Side on', [1.2, 1.0, 2.6], [-0.5, 0.75, 2.4], 26),
    top: cam(t, 'From above', [-0.65, 2.3, 2.62], [-0.7, 0.7, 2.3], 24),
  }),
};

/** Her seat for the real sit on the couch (his head bone) or the bed (the trunk-riding seat), facing out. */
function realSeat(man: CharacterEntity, p: Place): ReturnType<typeof faceSit> {
  if (p.piece === 'Bed') {
    const a = faceSit(man.id, 'feet', p.lift);
    a.rotationDeg = { yaw: 120, pitch: 0, roll: 0 };
    return a;
  }
  const a = createAttachment({ type: 'character', id: man.id }, 'sit', {
    position: [0, -0.016, 0.117], normal: [0, -0.214, 0.977], forward: [0, -0.977, -0.214], bone: 'head',
  });
  a.offset = [0, p.lift, 0];
  a.rotationDeg = { yaw: -90, pitch: 0, roll: 0 };
  return { ...a, clipId: 'clip.sit_couch' };
}

function realSitStage(o: StageInput, p: Place): Stage {
  const t = o.t;
  if (p.piece === 'Couch') for (const name of ['Coffee table', 'Books', 'Throw pillows']) t.removePiece(name);
  const man = makeHim(t, o.him, o.dress, 'session');
  const girls = o.girls.map((g) => makeGirl(t, g, o.dress, 'session'));
  for (const c of [man, ...girls]) c.polish = { ...DEFAULT_POLISH, ...c.polish, transitions: false };
  const piece = t.piece(p.piece);
  const lie = { ...createAttachment({ type: 'object', id: piece.id }, 'lay-back', { position: p.lie.at, normal: [0, 1, 0], forward: p.lie.forward }), clipId: 'clip.lie_back' };
  man.attachment = structuredClone(lie);
  man.pose.clipId = 'clip.lie_back';
  t.attachAt(man, 0, lie, pose(p.aside, 0), 'clip.lie_back');
  t.lookAt(man, [p.face[0], p.face[1] + 1.2, p.face[2]]);
  t.riderY = p.lift;
  const onFace = (her: CharacterEntity, at: number): void => {
    const seat = realSeat(man, p);
    if (at < 0.05) {
      her.attachment = structuredClone(seat);
      her.pose.clipId = 'clip.sit_couch';
      t.block(her, 'base', 'clip.sit_couch', 0, 0.5, { blendIn: 0, blendOut: 0.3 });
    } else t.cutTo(her, at, 'clip.sit_couch');
    t.attachAt(her, at, seat, pose(p.aside, 0), 'clip.sit_couch');
    // Her feet on the floor (the seated leg fit), not the rider straddle.
    t.legs(her, at, 'feet-down');
    t.keys(her.id, 'attachment.offset.y', [[at, p.lift]]);
  };
  const wait = (her: CharacterEntity, slot: number, at: number): void => {
    const spot: Vec3 = [p.wait[0] + slot * 0.6, 0, p.wait[2]];
    if (at < 0.05) {
      her.attachment = null;
      her.transform.position = [...spot];
      her.transform.rotationDeg = [0, -120, 0];
      her.pose.clipId = 'clip.idle_breathing';
    }
    t.attachAt(her, at, null, pose(spot, -120), 'clip.idle_breathing');
    t.place(her, at, spot, -120);
    t.legs(her, at, 'auto');
  };
  onFace(girls[0]!, 0);
  girls.slice(1).forEach((g, i) => wait(g, i, 0));
  t.expression(girls[0]!, 'expr_smirk', 0.4, 2.4, 0.8);
  const shots = p.cameras(t);
  const settled = new Set<string>();
  let rider: CharacterEntity = girls[0]!;
  const stage: Stage = {
    man, girls, guys: [], shots, opening: shots.wide, pov: povCamera(t, man, girls[0]!, { eyes: p.face, offset: p.pov, bone: 'spine_02', frame: [0, 0.2], mm: 13 }),
    posture: 'lying', rider, riderY: p.lift - 0.04,
    focus: p.face, after: p.after, afterActivity: p.piece === 'Couch' ? 'tv' : 'bed_phone',
    bare: [p.piece === 'Couch' ? { at: [-5.8, 0.62, 1.85], facing: [0, 0, 1], shoulderY: 1.28 } : { at: [-0.73, 0.75, 2.2], facing: [0, 0, -1], shoulderY: 1.3 }],
    settle: (from) => settle(t.doc, rider, man, p.lift - 0.04, from, settled),
    swap: (g, at) => {
      if (g === rider) return;
      wait(rider, Math.max(0, girls.indexOf(rider) - 1), at);
      onFace(g, at);
      aimPov(t, stage.pov, g);
      rider = g;
      stage.rider = g;
    },
  };
  return stage;
}

/** Movie night: the real sit on him on the couch (with two girls, the seat war: they swap). */
export const couchSitStage = (o: StageInput): Stage => realSitStage(o, COUCH);
/** The real sit on the bed. */
export const bedRealSitStage = (o: StageInput): Stage => realSitStage(o, BED);
