// The free-roam document (docs/GAME_PLAN.md §4.1): the furnished house with him and every girl (the ones out of the
// house hidden by the door), a short looping timeline that plays while you walk (idles, fart events, clouds and sounds
// run on it as in the films), the lighting preset of the time of day. Built with the film kit under the game's one slug,
// so the room pieces get the same ids in every document the game builds (the viewport keeps them loaded between free
// roam, cut scenes and sessions).
import type { SceneDoc, Vec3 } from '../../document/types.ts';
import { filmLook } from '../../../tools/filmLook.ts';
import { LongFilm } from '../../../tools/longFilms/kit.ts';
import { GIRL_IDS, type GirlId } from '../core/contracts.ts';
import type { DressLevel, HisLook } from '../core/types.ts';
import { ROAM_COFFEE_TABLE } from '../data/activities.ts';
import { ROAM_DURATION } from '../data/house.ts';
import { makeGirl, makeHim, OFFSTAGE } from './cast.ts';

/** The game's slug: the seed of every room piece id. */
export const GAME_SLUG = 'game-pass-out';
export { ROAM_DURATION };

export type LightingPreset = 'day' | 'night' | 'golden' | 'moody' | 'overcast';

export interface Placement {
  at: Vec3;
  /** Degrees (0 faces +Z). */
  yaw: number;
  clipId: string;
}

export interface HouseOptions {
  him: HisLook;
  dress: DressLevel;
  preset: LightingPreset;
  himAt: Placement;
  /** S1: Sophie's spot (kept for callers that place only her). */
  sophieAt?: Placement;
  /** Where each girl in the house stands; the others are out (hidden outside the front door). */
  girlsAt?: Partial<Record<GirlId, Placement>>;
}

/** A film-kit builder for one of the game's documents (same slug: same room piece ids). */
export function gameFilm(name: string, preset: LightingPreset, duration: number): LongFilm {
  const t = new LongFilm(GAME_SLUG, name, { presetId: preset }, duration);
  t.realFarts = 'varied';
  // The game is played on a landscape screen.
  t.doc.render = { ...t.doc.render, width: 1920, height: 1080 };
  return t;
}

/** Sets a fresh character's spot, facing and default clip. */
export function place(c: { transform: { position: Vec3; rotationDeg: Vec3 }; pose: { clipId: string } }, p: Placement): void {
  c.transform.position = [p.at[0], 0, p.at[2]];
  c.transform.rotationDeg = [0, p.yaw, 0];
  c.pose.clipId = p.clipId;
}

/** The house in free roam: no cameras (the game's own camera follows him), the timeline playing from 0. */
export function buildHouseDoc(o: HouseOptions): SceneDoc {
  const t = gameFilm('Pass Out · the house', o.preset, ROAM_DURATION);
  roamFurniture(t);
  const him = makeHim(t, o.him, o.dress, 'roam');
  place(him, o.himAt);
  const at: Partial<Record<GirlId, Placement>> = { ...(o.sophieAt ? { sophie: o.sophieAt } : {}), ...o.girlsAt };
  GIRL_IDS.forEach((id, i) => {
    const c = makeGirl(t, id, o.dress, 'roam');
    const p = at[id];
    if (p) place(c, p);
    else {
      place(c, { at: [OFFSTAGE[0] + i * 0.7, 0, OFFSTAGE[2]], yaw: 180, clipId: 'clip.idle_breathing' });
      c.visible = false;
    }
  });
  const doc = t.doc;
  filmLook(doc);
  doc.activeCameraId = null;
  doc.timeline.loop = true;
  // No automatic foley in free roam: it would be derived from the default walk pose over the whole looping timeline
  // (and re-planned on every clip change); cut scenes and sessions keep it.
  doc.foley = { ...(doc.foley ?? {}), enabled: false };
  return doc;
}

/** Free roam's furniture: the coffee table (and its books) nearer the TV, for a walking strip in front of the couch. */
export function roamFurniture(t: LongFilm): void {
  const table = t.piece('Coffee table');
  const dz = ROAM_COFFEE_TABLE[2] - table.transform.position[2];
  table.transform.position = [ROAM_COFFEE_TABLE[0], ROAM_COFFEE_TABLE[1], ROAM_COFFEE_TABLE[2]];
  const books = t.doc.order.map((id) => t.doc.entities[id]).find((e) => e?.kind === 'prop' && e.name === 'Books' && e.cellId === 'living');
  if (books?.kind === 'prop') books.transform.position = [books.transform.position[0], books.transform.position[1], books.transform.position[2] + dz];
}
