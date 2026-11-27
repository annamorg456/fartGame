// The game's cast as document characters (docs/GAME_PLAN.md §3, §2, §9): him from the creator's choices, the girls from
// the films' cast presets (data/girlLooks.ts), dressed for the dress level on the stage. Everyone is 20 to 26 with light
// skin and brown eyes; the women keep long hair, the men a short cut (CLAUDE.md fixed rules). Every document the game
// builds holds the whole cast under fixed ids (the ones not in the scene hidden), so the viewport never reloads them.
import { DEFAULT_LIFE } from '../../animation/life/settings.ts';
import { BROWN_EYES } from '../../character/head/params.ts';
import type { CharacterEntity, SceneDoc, Vec3 } from '../../document/types.ts';
import type { LongFilm } from '../../../tools/longFilms/kit.ts';
import { GIRL_IDS, type GirlId, type GuyId } from '../core/contracts.ts';
import { effectiveDress, type Stage } from '../core/dress.ts';
import type { DressLevel, HisLook } from '../core/types.ts';
import { FACE_PRESETS, GIRL_ENTITY, GUY_ENTITY, HIM_ID } from '../data/cast.ts';
import { GUY_LOOKS } from '../data/guyLooks.ts';
import { GIRL_LOOKS } from '../data/girlLooks.ts';
import { FRONT_DOOR } from '../data/house.ts';
import { hisFields } from '../data/hisLook.ts';
import { kitData } from '../../../tools/kitData.ts';

/** Renames an entity id everywhere in a document (fresh builds only: ids are 12-character hashes, unique in it). */
export function rekey(doc: SceneDoc, from: string, to: string): SceneDoc {
  if (from === to) return doc;
  return JSON.parse(JSON.stringify(doc).split(`"${from}"`).join(`"${to}"`)) as SceneDoc;
}

export function removeEntity(doc: SceneDoc, id: string): void {
  delete doc.entities[id];
  doc.order = doc.order.filter((e) => e !== id);
  delete doc.timeline.tracks[id];
}

/** Moves a fresh entity to a fixed id (nothing refers to it yet). */
export function fixId(doc: SceneDoc, e: CharacterEntity, id: string): void {
  if (e.id === id) return;
  delete doc.entities[e.id];
  doc.order = doc.order.map((x) => (x === e.id ? id : x));
  e.id = id;
  doc.entities[id] = e;
}

function quiet(c: CharacterEntity): void {
  c.smell = { enabled: false };
  c.life = { ...DEFAULT_LIFE, fidgets: false, speakers: true };
}

/** Him: a library man's face, the picked body, light skin, brown eyes, a short cut, his underwear (data/hisLook.ts). */
export function makeHim(t: LongFilm, look: HisLook, dress: DressLevel, stage: Stage): CharacterEntity {
  const c = t.character(FACE_PRESETS[Math.max(0, Math.min(FACE_PRESETS.length - 1, Math.round(look.face)))]!, { name: look.name || 'You', offset: 0.3 });
  Object.assign(c, hisFields(look, dress, stage, (id) => kitData().presets.find((x) => x.id === id)));
  quiet(c);
  fixId(t.doc, c, HIM_ID);
  return c;
}

/** A girl from her cast preset (long hair, light skin, brown eyes, 20 to 26), dressed for the dress level on the stage. */
export function makeGirl(t: LongFilm, id: GirlId, dress: DressLevel, stage: Stage): CharacterEntity {
  const look = GIRL_LOOKS[id];
  const c = t.character(look.preset, { name: look.name, offset: look.offset });
  c.body = { ...c.body, age: Math.min(c.body.age, 0.15) };
  c.head = { ...c.head, eyes: BROWN_EYES, skin: look.skin };
  c.hair = { ...c.hair, styleId: look.hair, color: look.hairColor };
  c.underlayer = { top: look.under.top, bottom: look.under.bottom, look: { color: look.under.color } };
  const worn = look.alwaysDressed ? 'dressed' : effectiveDress(dress, stage);
  if (worn === 'dressed') c.outfit = { items: look.dressed.map((g) => ({ assetId: g.assetId, look: { color: g.color } })) };
  else if (worn === 'underwear') c.outfit = { items: [] };
  else c.outfit = { items: [], bare: ['under_lower'] };
  quiet(c);
  fixId(t.doc, c, GIRL_ENTITY[id]);
  return c;
}

/** Another guy (Luca, Marco): his cast preset, light skin, brown eyes, a short cut; his underwear in sessions. */
export function makeGuy(t: LongFilm, id: GuyId, dress: DressLevel, stage: Stage): CharacterEntity {
  const look = GUY_LOOKS[id];
  const c = t.character(look.preset, { name: look.name, offset: look.offset });
  c.body = { ...c.body, age: Math.min(c.body.age, 0.15) };
  c.head = { ...c.head, eyes: BROWN_EYES, skin: look.skin };
  c.hair = { ...c.hair, styleId: look.hair, color: look.hairColor };
  c.underlayer = { bottom: 'boxer_briefs', look: { color: look.underwearColor } };
  c.outfit = effectiveDress(dress, stage) === 'dressed'
    ? { items: [{ assetId: 'garment.tshirt', look: { color: look.shirt } }, { assetId: 'garment.jeans' }] }
    : { items: [] };
  quiet(c);
  fixId(t.doc, c, GUY_ENTITY[id]);
  return c;
}

/** Sophie (S1's builder name). */
export function makeSophie(t: LongFilm, dress: DressLevel, stage: Stage): CharacterEntity {
  return makeGirl(t, 'sophie', dress, stage);
}

/** Where the cast not in a scene waits: outside the front door, hidden. */
export const OFFSTAGE: Vec3 = [FRONT_DOOR.outside.at[0], 0, FRONT_DOOR.outside.at[2] + 0.6];

/**
 * The girls not in this scene, hidden outside the front door (so the viewport keeps every girl loaded across scenes).
 * `free roam` dress: they are never seen. Returns the ones it added.
 */
export function parkOthers(t: LongFilm, inScene: readonly GirlId[], dress: DressLevel): CharacterEntity[] {
  const out: CharacterEntity[] = [];
  GIRL_IDS.forEach((id, i) => {
    if (inScene.includes(id)) return;
    const c = makeGirl(t, id, dress, 'roam');
    c.visible = false;
    c.attachment = null;
    c.transform.position = [OFFSTAGE[0] + i * 0.7, 0, OFFSTAGE[2]];
    c.pose.clipId = 'clip.idle_breathing';
    out.push(c);
  });
  return out;
}
