// Hide and seek: on all fours in the closet ("Hide and seek: the closet", tools/longFilms/hideAndSeekSet.ts, measured
// there; the approved "kneel on all 4 farting" pose): the tight crawl-in closet against the bedroom's east wall; he half
// lies, half sits in it, the back of his head on its back wall; she found him and kneels over him on all fours, her hips
// at his face (his nose about 2 cm from her), her feet flat under her hips. The film's set is used as it is: its intoCloset
// and its six closet cameras (darker inside: the doorway lights his face and her hips), and its trick of two closets
// (the big one while a camera inside is on air, its front wall gone when the camera stands at it; the small one from the
// room), applied to the live camera track after every write. The farts fill the small closet. One girl at a time in
// there (no turns): the others wait in the bedroom.
import type { Attachment } from '../../../interaction/attachment/model.ts';
import type { CharacterEntity, Vec3 } from '../../../document/types.ts';
import {
  CLOSET_CENTRE, CLOSET_FRONT, CLOSET_YAW, closetCameras, FACE, intoCloset, SHELL_CENTRE, toWorld,
} from '../../../../tools/longFilms/hideAndSeekSet.ts';
import { LongFilm } from '../../../../tools/longFilms/kit.ts';
import type { HisLook } from '../../core/types.ts';
import { makeGirl, makeHim } from '../cast.ts';
import { settle } from './floor.ts';
import { povCamera } from './pov.ts';
import type { Stage, StageInput } from './types.ts';

/** The game's day presets are brighter than the film's night: a little less dark inside than its −2.6 EV. */
const CLOSET_EV = -1.4;

/**
 * W5, the game's fit over the film's (its Liam is not the game's him; tools/gameProbe.ts --position all_fours): her seat
 * height on his spine (the film's RIDER_Y is 0.28) and how far along it toward his feet (+) or his head (−), metres in
 * her kneeling frame (the film's values left his nose 4.2 to 5.5 cm from her; these 0.5 to 1.8 cm, never in); and
 * per body type of his how far his frame moves toward the closet's foot end (the recline's mix of two clips lands each
 * body elsewhere: the skinny one's head went 20 cm through the back wall, the built one's feet 14 cm through the foot
 * end; with these every body spans the closet's middle 1.42 m, 11 cm clear of each end).
 */
export const CLOSET_FIT = { riderY: 0.218, ahead: -0.046, him: { normal: 0, skinny: 0.315, built: -0.245, fit: 0.02 } as Record<HisLook['body'], number> };

/** Every attachment of a character (its own and its keys'), changed once each. */
function eachAttachment(t: StageInput['t'], c: CharacterEntity, f: (a: Attachment) => void): void {
  const seen = new Set<Attachment>();
  const visit = (a: Attachment | null | undefined): void => {
    if (!a || seen.has(a)) return;
    seen.add(a);
    f(a);
  };
  visit(c.attachment);
  for (const k of t.doc.timeline.tracks[c.id]?.attachKeys ?? []) visit(k.value.attachment);
}

/** The game's fit (CLOSET_FIT) on the film's placement: him along the closet per body type, her seat on him. */
function gameFit(t: StageInput['t'], man: CharacterEntity, her: CharacterEntity, body: HisLook['body']): void {
  const r = (v: number): number => Math.round(v * 10000) / 10000;
  const along = CLOSET_FIT.him[body] ?? 0;
  eachAttachment(t, man, (a) => {
    if (a.target.type !== 'object' || !along) return;
    a.offset = [a.offset[0], a.offset[1], r(a.offset[2] + along)];
  });
  eachAttachment(t, her, (a) => {
    if (a.target.type === 'character') a.offset = [a.offset[0], CLOSET_FIT.riderY, r(a.offset[2] + CLOSET_FIT.ahead)];
  });
  for (const k of t.doc.timeline.tracks[her.id]?.params?.['attachment.offset.y'] ?? []) k.value = CLOSET_FIT.riderY;
  t.riderY = CLOSET_FIT.riderY;
}

export function closetStage(o: StageInput): Stage {
  const t = o.t;
  const closet = t.prop('prop.hide_closet', 'Walk-in closet', toWorld(CLOSET_CENTRE), CLOSET_YAW);
  const front = t.prop('prop.hide_closet_front', 'Walk-in closet front', toWorld(CLOSET_FRONT), CLOSET_YAW);
  const shell = t.prop('prop.hide_closet_outside', 'Walk-in closet (outside)', toWorld(SHELL_CENTRE), CLOSET_YAW);
  const man = makeHim(t, o.him, o.dress, 'session');
  const girls = o.girls.map((g) => makeGirl(t, g, o.dress, 'session'));
  const her = girls[0]!;
  const pair = intoCloset(t, closet, man, her, 0, o.duration, [[2.7, 0, 3.3], [2.65, 0, 2.75]]);
  gameFit(t, man, her, o.him.body);
  girls.slice(1).forEach((g, i) => {
    const spot: Vec3 = [2.2 + i * 0.6, 0, 2.1];
    g.attachment = null;
    g.transform.position = [...spot];
    g.transform.rotationDeg = [0, 60, 0];
    g.pose.clipId = 'clip.idle_breathing';
  });
  const cams = closetCameras(t);
  // Her face from the side: the film's aim is on its own girl's (the game's fit left hers at the frame's corner).
  const hers = t.shotCamera('Her face, from the side', toWorld([0.16, 0.95, 0.74]), toWorld([0.24, 0.78, 0.03]), 32);
  t.exposure(hers, [[0, CLOSET_EV]]);
  cams.all.push(hers);
  cams.inside.push(hers);
  cams.atFront.push(hers);
  cams.shots.herFace = hers;
  for (const c of cams.all) {
    c.aspect = '16:9';
    const list = t.doc.timeline.tracks[c.id]?.params?.['camera.exposure'];
    if (list) for (const k of list) k.value = CLOSET_EV;
  }
  pair.recline();
  t.expression(her, 'expr_smirk', 0.4, 2.4, 0.85);
  // His view: the film's (over his head, down her back to her head; as dark as the closet's cameras; the big closet). His
  // feet are toward +Z here: 16 cm back toward the wall, 19 cm up (stages/floorFours.ts foursEyes).
  const pov = povCamera(t, man, her, { eyes: FACE, offset: [0, 0.19, -0.16], bone: 'spine_03', frame: [0, 0.1], mm: 18 });
  t.exposure(pov, [[0, CLOSET_EV]]);
  const inIds = new Set([...cams.inside.map((c) => c.id), pov.id]);
  const frontIds = new Set(cams.atFront.map((c) => c.id));
  const settled = new Set<string>();
  return {
    man, girls, guys: [], shots: cams.shots, opening: cams.shots.wide, pov, posture: 'lying', rider: her, riderY: CLOSET_FIT.riderY,
    box: shell, focus: FACE, after: { x: 2.4, z: 2.4, yaw: 90 }, afterActivity: 'phone',
    bare: [{ at: toWorld([-0.65, 0.7, 0.03]), facing: [0, 0, 1], shoulderY: 0.95 }],
    settle: (from) => settle(t.doc, her, man, CLOSET_FIT.riderY, from, settled),
    // Half lying, half sitting (the reactions' lying moves are for a man flat on his back): his face and his voice,
    // sniffing first, as the film answers in here.
    react: (b, _event, answer) => {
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
    },
    // Which closet is seen, from the camera on air (the film's closetSet on the live track).
    afterCuts: (cuts) => {
      const keys = { closet: [] as Array<[number, 0 | 1]>, front: [] as Array<[number, 0 | 1]>, shell: [] as Array<[number, 0 | 1]> };
      const push = (list: Array<[number, 0 | 1]>, at: number, v: 0 | 1): void => {
        if (list.at(-1)?.[1] !== v) list.push([at, v]);
      };
      for (const cut of cuts) {
        const inner = inIds.has(cut.camera.id);
        push(keys.closet, cut.at, inner ? 1 : 0);
        push(keys.front, cut.at, inner && !frontIds.has(cut.camera.id) ? 1 : 0);
        push(keys.shell, cut.at, inner ? 0 : 1);
      }
      for (const [prop, list, none] of [[closet, keys.closet, 0], [front, keys.front, 0], [shell, keys.shell, 1]] as const) {
        const params = ((t.doc.timeline.tracks[prop.id] ??= {}).params ??= {});
        params['prop.visible'] = [];
        t.visible(prop, list.length ? list : [[0, none]]);
      }
    },
  };
}
