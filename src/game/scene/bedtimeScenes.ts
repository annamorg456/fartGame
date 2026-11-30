// Bedtime's cut scenes (the user, 2026-11-30), built with the film kit and baked as `cut-bed-<body>` (tools/gamePack/
// bedtimeSets.ts); the lean runtime plays them with their lines and choices (engine/bedScene.ts) on its own lenses
// (engine/bedShots.ts):
//   ask      night, by the bed: she stretches, and asks him: bed, or stay up?
//   charger  in bed under the duvet, she on her stomach looking at him: "I think I lost my charger under the blankets."
//   crawl    he crawls about under it, head first toward the foot: the bump travels down the bed
//   pillow   no duvet: she on her stomach looking at him, he lies down beside her, "nuh-uh, your pillow is this one", her hips
//            shake a little; he lowers his face flat onto her seat; she lets one go
// House coordinates (stages/bedProne.ts). Free roam's clothes in `ask`, the session's from then on.
import type { CharacterEntity, SceneDoc, Vec3 } from '../../document/types.ts';
import { pose } from '../../../tools/boxFilmBuilder.ts';
import { filmLook } from '../../../tools/filmLook.ts';
import { rand } from '../core/random.ts';
import type { DressLevel, HisLook } from '../core/types.ts';
import { writeFart } from '../session/fartWriter.ts';
import { makeGirl, makeHim, parkOthers } from './cast.ts';
import { gameFilm, type LightingPreset } from './house.ts';
import { herProne, hisFaceRest, HER_FACE, layOn } from './stages/bedProne.ts';

export interface BedtimeInput {
  him: HisLook;
  dress: DressLevel;
  preset: LightingPreset;
  seed: number;
}

export interface BedtimeScene {
  doc: SceneDoc;
  duration: number;
  him: CharacterEntity;
  her: CharacterEntity;
  /** Scene seconds the runtime needs (the lines, the loop while a question waits, the fart). */
  marks: Record<string, number>;
}

export type BedtimeName = 'ask' | 'charger' | 'crawl' | 'pillow_in' | 'pillow_down';

type Film = ReturnType<typeof gameFilm>;

const round2 = (v: number): number => Math.round(v * 100) / 100;
const yawTo = (from: Vec3, to: Vec3): number => round2((Math.atan2(to[0] - from[0], to[2] - from[2]) * 180) / Math.PI);

function film(name: string, o: BedtimeInput, length: number, stage: 'roam' | 'session'): { t: Film; man: CharacterEntity; her: CharacterEntity } {
  const t = gameFilm(`Pass Out · ${name}`, o.preset, length);
  const man = makeHim(t, o.him, o.dress, stage);
  const her = makeGirl(t, 'sophie', o.dress, stage);
  parkOthers(t, ['sophie'], o.dress);
  return { t, man, her };
}

function finish(t: Film, duration: number, man: CharacterEntity, her: CharacterEntity, marks: Record<string, number>): BedtimeScene {
  // One camera on the track (the runtime has its own lenses).
  const c = t.shotCamera('Bedtime', [1.5, 1.45, 1.75], [-0.4, 0.68, 2.75], 24);
  c.aspect = '16:9';
  t.cuts([{ camera: c, at: 0 }]);
  filmLook(t.doc);
  t.doc.timeline.duration = duration;
  t.doc.foley = { ...(t.doc.foley ?? {}), enabled: false };
  return { doc: t.doc, duration, him: man, her, marks };
}

/** Where they stand by the bed. */
export const ASK_HER: Vec3 = [1.35, 0, 2.45];
export const ASK_HIM: Vec3 = [2.05, 0, 3.05];

export function buildAskScene(o: BedtimeInput): BedtimeScene {
  const { t, man, her } = film('bed or not', o, 14, 'roam');
  const stand = (c: CharacterEntity, at: Vec3, to: Vec3): void => {
    c.attachment = null;
    c.transform.position = [...at];
    c.transform.rotationDeg = [0, yawTo(at, to), 0];
    c.pose.clipId = 'clip.idle_breathing';
    t.attachAt(c, 0, null, pose(at, yawTo(at, to)), 'clip.idle_breathing');
    t.place(c, 0, at, yawTo(at, to));
  };
  stand(her, ASK_HER, ASK_HIM);
  stand(man, ASK_HIM, ASK_HER);
  t.lookAt(man, her);
  t.block(her, 'base', 'clip.stretch', 0.3, 3.4, { blendIn: 0.3, blendOut: 0.4 });
  t.expression(her, 'expr_eyes_closed', 0.7, 2.0, 0.9);
  t.expression(her, 'expr_relief', 2.4, 1.6, 0.7);
  t.expression(her, 'expr_smile', 4.2, 4.0, 0.45);
  return finish(t, 10, man, her, { line: 3.6, loopFrom: 4.6, loopTo: 10 });
}

/** He lies on his back on his half (the south), looking over at her. */
function himBeside(t: Film, man: CharacterEntity): void {
  t.seat(man, 'Bed', 'lie_right', 'clip.lie_back');
  t.attachAt(man, 0, t.seatOn('Bed', 'lie_right', 'clip.lie_back'), pose([0.3, 0, 4.3], 180), 'clip.lie_back');
  t.lookAt(man, HER_FACE);
}

export function buildChargerScene(o: BedtimeInput): BedtimeScene {
  const { t, man, her } = film('the charger', o, 12, 'session');
  t.blanket('Bed', 1.0);
  layOn(t, her, herProne(t), 'clip.prone_pillow', 12, [-0.65, 0, 1.6]);
  himBeside(t, man);
  t.expression(her, 'expr_smile', 0.4, 2.2, 0.5);
  t.expression(her, 'expr_smirk', 5.2, 4, 0.7);
  return finish(t, 10, man, her, { line: 2.0, loopFrom: 3.2, loopTo: 10 });
}

/** His crawl under it: on his knees and forearms, facing the foot, from his pillow down past her hips (offsets on the foot anchor). */
export const CRAWL = { from: [0.33, 1.62], to: [0.14, 0.86], yaw: 180, seconds: 6.2 } as const;

export function buildCrawlScene(o: BedtimeInput): BedtimeScene {
  const { t, man, her } = film('under the blankets', o, 12, 'session');
  t.blanket('Bed', 1.0);
  layOn(t, her, herProne(t), 'clip.prone_pillow', 12, [-0.65, 0, 1.6]);
  const seat = t.seatOn('Bed', 'kneel_foot', 'clip.cov_kneel_foot_search', { offset: [CRAWL.from[0], 0, CRAWL.from[1]], yaw: CRAWL.yaw });
  layOn(t, man, seat, 'clip.cov_kneel_foot_search', 12, [0.3, 0, 4.3]);
  const end = CRAWL.seconds;
  t.keys(man.id, 'attachment.offset.x', [[0, CRAWL.from[0]], [1.0, CRAWL.from[0]], [end, CRAWL.to[0]]]);
  t.keys(man.id, 'attachment.offset.z', [[0, CRAWL.from[1]], [0.6, CRAWL.from[1]], [end, CRAWL.to[1]]]);
  t.expression(her, 'expr_smirk', 0.8, 2.4, 0.85);
  t.expression(her, 'expr_hold_laugh', 4.4, 2.2, 0.7);
  return finish(t, round2(end + 0.6), man, her, { line: 0.5, warm: 4.3 });
}

/** The first half's clock: he is down beside her; her line and the pan to her hips; her second line. */
const IN = { line1: 4.4, pan: 5.6, shake: 6.1, line2: 8.4, end: 11.6 } as const;

export function buildPillowInScene(o: BedtimeInput): BedtimeScene {
  const { t, man, her } = film('your pillow', o, IN.end + 1, 'session');
  layOn(t, her, herProne(t), 'clip.prone_pillow', IN.end + 1, [-0.65, 0, 1.6]);
  // Her hips shake a little (0.5 to 3.4 s of the clip) as the lens comes to them.
  t.block(her, 'base', 'clip.prone_shake', IN.shake, 4.4, { blendIn: 0.25, blendOut: 0.4 });
  t.expression(her, 'expr_smile', 0.3, 3.0, 0.55);
  t.expression(her, 'expr_smirk', IN.line1 - 0.4, 7.0, 0.85);
  // He gets into bed on his side (the clip's first second lifts a duvet there is none of here: left out).
  // Over the made bed's duvet (under the clip's own he lies that much lower).
  const getIn = t.seatOn('Bed', 'get_in_r', 'clip.bed_get_in_r_back', { offset: [0, 0.05, 0] });
  man.attachment = structuredClone(getIn);
  man.pose.clipId = 'clip.bed_lie_r_back';
  t.attachAt(man, 0, getIn, pose([0.3, 0, 4.3], 180), 'clip.bed_lie_r_back');
  t.block(man, 'base', 'clip.bed_get_in_r_back', 0, 4.9 - 1.3, { offset: 1.3, blendIn: 0, blendOut: 0 });
  t.block(man, 'base', 'clip.bed_lie_r_back', 4.9 - 1.3, IN.end - 2, { loop: true, blendIn: 0.4, blendOut: 0 });
  t.lookAt(man, HER_FACE);
  return finish(t, IN.end, man, her, { ...IN });
}

/** The second half's: his face goes down flat on her seat; her third line; she lets one go. */
const DOWN = { rest: 2.2, line3: 3.6, fart: 7.4, end: 12.4 } as const;

export function buildPillowDownScene(o: BedtimeInput): BedtimeScene {
  const { t, man, her } = film('your pillow', o, DOWN.end + 1, 'session');
  layOn(t, her, herProne(t), 'clip.prone_pillow', DOWN.end + 1, [-0.65, 0, 1.6]);
  const rest = hisFaceRest(t, o.him.body);
  man.attachment = structuredClone(rest);
  man.pose.clipId = rest.clipId;
  t.attachAt(man, 0, rest, pose([0.3, 0, 4.3], 180));
  t.block(man, 'base', 'clip.prone_face_in', 0, DOWN.rest, { blendIn: 0, blendOut: 0 });
  t.block(man, 'base', 'clip.prone_face_rest', DOWN.rest, DOWN.end + 1 - DOWN.rest, { loop: true, blendIn: 0, blendOut: 0 });
  t.expression(her, 'expr_smirk', DOWN.line3 - 0.8, 3.0, 0.85);
  t.expression(her, 'expr_strain', DOWN.fart - 1.2, 1.2, 0.75);
  t.expression(her, 'expr_relief', DOWN.fart + 0.5, 2.0, 0.85);
  const { event } = writeFart(t.doc, her.id, 'long', DOWN.fart, rand(o.seed), 1);
  // He sniffs first, then it reaches him.
  t.expression(man, 'expr_sniff', DOWN.fart + 0.9, 1.1, 0.9);
  t.smellBody(man, 'sniff', DOWN.fart + 0.9, event, { family: 'lie_front', scale: 0.5, length: 2.2 });
  t.voice(man, 'sniff', DOWN.fart + 1.2, 0.6);
  t.expression(man, 'expr_stink_shut', DOWN.fart + 2.1, 2.4, 0.95);
  t.smellBody(man, 'notice', DOWN.fart + 2.1, event, { family: 'lie_front', scale: 0.6, length: 2.2 });
  t.voice(man, 'cough', DOWN.fart + 2.6, 0.6);
  return finish(t, DOWN.end, man, her, { ...DOWN });
}

export const BEDTIME_SCENES: Readonly<Record<BedtimeName, (o: BedtimeInput) => BedtimeScene>> = {
  ask: buildAskScene, charger: buildChargerScene, crawl: buildCrawlScene, pillow_in: buildPillowInScene, pillow_down: buildPillowDownScene,
};
