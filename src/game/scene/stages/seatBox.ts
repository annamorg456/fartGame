// Gaming: the seat box ("Seat box", tools/longFilms/seatBox.ts; "Gamer girl"): in the game room, facing the TV, the seat
// box chair (its seat a U round his head) and a narrow bench in front of it; he lies on his back on the bench, his head
// on the chair's head board inside the U (his face level with the seat), his wrists cuffed under the bench; she sits on
// the chair facing along his body, her bottom on the seat over his face, knees apart, feet flat either side of the
// bench. No arm moves for him (cuffed). The film's measured layout, moved from the bedroom to the game room (her facing
// +Z in both: a translation only). Cameras behind, beside and above-behind her; her face framed to her shoulders.
import type { CameraEntity, CharacterEntity, PropEntity, Vec3 } from '../../../document/types.ts';
import { createAttachment } from '../../../interaction/attachment/model.ts';
import { DEFAULT_FIT } from '../../../interaction/fit/layer.ts';
import { pose } from '../../../../tools/boxFilmBuilder.ts';
import type { ShotSet } from '../../../../tools/longFilms/shots.ts';
import { makeGirl, makeHim } from '../cast.ts';
import { aimPov, povCamera } from './pov.ts';
import { cam16, cur, type Stage, type StageInput } from './types.ts';

/** The film's chair spot (the bedroom), and the game's (the game room, facing the TV on the south wall). */
const FILM_CHAIR: Vec3 = [3.0, 0, 2.3];
const CHAIR: Vec3 = [6.3, 0, -3.75];
const D: Vec3 = [CHAIR[0] - FILM_CHAIR[0], 0, CHAIR[2] - FILM_CHAIR[2]];
/** A film-space point in the game room. */
const g = (p: Vec3): Vec3 => [Math.round((p[0] + D[0]) * 1000) / 1000, p[1], Math.round((p[2] + D[2]) * 1000) / 1000];
const BENCH: Vec3 = g([3.0, 0, 3.27]);
/**
 * His frame on the bench's top (bench-local, forward = his feet), her seat on the chair (chair-local). E2B, probed with
 * the game's cast (tools/seatedProbe.ts --position seat_box): the film's values (Maya, frame x -0.36, seat 0.45) put
 * Sophie's feet 6.5 cm through the floor, his nose up to 6.8 cm into her on the sniff and his head and chest into the
 * chair; 5 cm toward his feet (her seat with him) and her seat 6 cm up: her feet on the floor, nobody in the chair, his
 * nose 2.3 to 2.6 cm from her on the sniff. Exported for the probe's --frame and --seat.
 */
export const HIS_FRAME: Vec3 = [-0.31, 0.26, 0];
export const HER_SEAT: Vec3 = [-0.07, 0.51, 0];
/** Her seat's height per his body (his face is higher on the bigger bodies: the built one's 2.4 cm). */
export const SEAT_Y_BODY: Readonly<Record<StageInput['him']['body'], number>> = { normal: 0, skinny: -0.01, built: 0.025, fit: 0.015 };
const CUFFS = 'clip.tied_wrists_under_lying';
const STAND: Vec3 = g([3.6, 0, 2.9]);
/** Where a girl waits for her turn: standing by the TV. */
const WAIT: Vec3 = [5.2, 0, -1.6];

export function seatBoxStage(o: StageInput): Stage {
  const t = o.t;
  t.removePiece('Bean bag');
  t.removePiece('Gaming chair');
  const chair: PropEntity = t.prop('prop.seat_box_chair', 'Seat box chair', CHAIR, 90);
  const bench: PropEntity = t.prop('prop.cuff_bench', 'Bench', BENCH, -90);
  const man = makeHim(t, o.him, o.dress, 'session');
  const girls = o.girls.map((id) => makeGirl(t, id, o.dress, 'session'));
  // On the bench with no lying fit (it read the chair as a pillow and lifted his head off the head board).
  const lie = createAttachment({ type: 'object', id: bench.id }, 'lay-back', { position: HIS_FRAME, normal: [0, 1, 0], forward: [1, 0, 0] });
  man.attachment = structuredClone(lie);
  man.pose.clipId = 'clip.lie_back';
  t.attachAt(man, 0, { ...lie, clipId: 'clip.lie_back' }, pose(STAND, 0), 'clip.lie_back');
  man.fit = { ...DEFAULT_FIT, ...man.fit, enabled: false };
  t.block(man, 'upper', CUFFS, 0, o.duration, { loop: true, weight: 1, blendIn: 0, blendOut: 0 });
  const seat = createAttachment({ type: 'object', id: chair.id }, 'sit', { position: [HER_SEAT[0], HER_SEAT[1] + (SEAT_Y_BODY[o.him.body] ?? 0), HER_SEAT[2]], normal: [0, 1, 0], forward: [-1, 0, 0] });
  const sitOn = (her: CharacterEntity, at: number): void => {
    // Her legs as the clip has them (knees apart, feet flat outside the bench).
    const h = cur(t, her);
    h.fit = { ...DEFAULT_FIT, ...h.fit, enabled: false, arms: 'off' };
    if (at < 0.05) {
      her.attachment = structuredClone(seat);
      her.pose.clipId = 'clip.sit_knees_apart';
    }
    t.attachAt(her, at, { ...seat, clipId: 'clip.sit_knees_apart' }, pose(STAND, 0), 'clip.sit_knees_apart');
    t.lookAt(h, [6.3, 0.9, -1.06]);
  };
  const wait = (her: CharacterEntity, slot: number, at: number): void => {
    const spot: Vec3 = [WAIT[0] - slot * 0.7, 0, WAIT[2]];
    if (at < 0.05) {
      her.attachment = null;
      her.transform.position = [...spot];
      her.transform.rotationDeg = [0, 160, 0];
      her.pose.clipId = 'clip.idle_breathing';
    }
    t.attachAt(her, at, null, pose(spot, 160), 'clip.idle_breathing');
    t.place(her, at, spot, 160);
  };
  sitOn(girls[0]!, 0);
  girls.slice(1).forEach((w, i) => wait(w, i, 0));
  t.expression(girls[0]!, 'expr_smirk', 0.4, 2.0, 0.6);
  t.expression(man, 'expr_hold_breath', 0.8, 2.0, 0.7);
  const shots = cameras(t);
  let current = girls[0]!;
  const stage: Stage = {
    // His eyes under her: the chair's back is behind her, so from under her thighs (toward his chest) up at her face; rolled
    // so his crown is the top of the frame (the look-at's world up put her face at the bottom).
    man, girls, guys: [], shots, opening: shots.wide,
    pov: povCamera(t, man, girls[0]!, { eyes: g([3.0, 0.42, 2.38]), offset: [0, 0, 0.16], bone: 'head', roll: 180 }),
    posture: 'headbox', rider: null, riderY: 0,
    focus: g([3.0, 0.42, 2.38]), after: { x: 5.2, z: -2.2, yaw: 180 }, afterActivity: 'game_desk',
    bare: [{ at: [CHAIR[0], 0.45, CHAIR[2]], facing: [0, 0, 1], shoulderY: 1.0 }],
    // No arm moves for a man whose wrists are cuffed: every Upper and Additive block but the cuffs' goes.
    settle: () => {
      const layers = t.doc.timeline.tracks[man.id]?.layers;
      if (!layers) return;
      if (layers.upper) layers.upper = layers.upper.filter((b) => b.clipId === CUFFS);
      if (layers.additive) layers.additive = layers.additive.filter((b) => !/lie_drum|tap_out|fist_shake|scratch|cover_nose|wave/.test(b.clipId));
    },
    swap: (her, at) => {
      if (her === current) return;
      wait(current, Math.max(0, girls.indexOf(current) - 1), at);
      sitOn(her, at);
      aimPov(t, stage.pov, her);
      current = her;
    },
  };
  return stage;
}

/** The film's 16:9 cameras, moved to the game room: behind, beside and above-behind her; her face to her shoulders. */
function cameras(t: StageInput['t']): ShotSet {
  const cam = (n: string, eye: Vec3, target: Vec3, mm: number): CameraEntity => cam16(t, n, g(eye), g(target), mm);
  const wide = cam('The seat box chair', [1.7, 1.35, 1.85], [3.0, 0.4, 2.8], 22);
  const behind = cam('Behind the chair', [3.0, 1.3, 1.45], [3.0, 0.5, 2.6], 26);
  return {
    wide,
    profileR: cam('His face under her', [3.45, 1.15, 2.05], [3.0, 0.45, 2.38], 30),
    face: cam('Her on the chair', [3.95, 0.95, 2.25], [3.0, 0.75, 2.33], 30),
    herFace: cam('Her face', [3.05, 1.18, 3.3], [3.0, 1.02, 2.4], 45),
    twoShot: cam('Side on', [4.3, 0.85, 2.3], [3.0, 0.4, 2.6], 22),
    low: behind,
    top: cam('From above, behind her', [3.0, 1.75, 1.75], [3.0, 0.35, 2.7], 26),
    front: behind,
    inserts: [cam('His cuffed hands', [3.6, 0.3, 2.95], [3.0, 0.15, 2.95], 35)],
  };
}
