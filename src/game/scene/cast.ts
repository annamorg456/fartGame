// The game's cast as document characters (docs/GAME_PLAN.md §3, §2): him from the creator's choices and Sophie from
// the films' cast preset, dressed for the dress level. Everyone is 20 to 26 with light skin and brown eyes; the women
// keep long hair, the men a short cut (CLAUDE.md fixed rules).
import { DEFAULT_LIFE } from '../../animation/life/settings.ts';
import { BROWN_EYES } from '../../character/head/params.ts';
import type { CharacterEntity, SceneDoc } from '../../document/types.ts';
import type { LongFilm } from '../../../tools/longFilms/kit.ts';
import { effectiveDress, type Stage } from '../core/dress.ts';
import type { DressLevel, HisLook } from '../core/types.ts';
import { BODY_PRESETS, FACE_PRESETS, HIS_SKIN } from '../data/cast.ts';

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

function quiet(c: CharacterEntity): void {
  c.smell = { enabled: false };
  c.life = { ...DEFAULT_LIFE, fidgets: false, speakers: true };
}

/** Him: a library man's face, the picked body, light skin, brown eyes, a short cut, his underwear. */
export function makeHim(t: LongFilm, look: HisLook, dress: DressLevel, stage: Stage): CharacterEntity {
  const face = FACE_PRESETS[Math.max(0, Math.min(FACE_PRESETS.length - 1, Math.round(look.face)))]!;
  const c = t.character(face, { name: look.name || 'You', offset: 0.3 });
  const bodySource = t.character(BODY_PRESETS[look.body], { name: 'body', offset: 0 });
  c.body = { ...bodySource.body, age: Math.min(bodySource.body.age, 0.15) };
  removeEntity(t.doc, bodySource.id);
  c.head = { ...c.head, skin: HIS_SKIN, eyes: BROWN_EYES };
  c.hair = { ...c.hair, styleId: look.hair === 'side_part' ? 'hair.side_part' : 'hair.short', color: look.hairColor };
  c.underlayer = { bottom: look.underwear, look: { color: look.underwearColor } };
  c.outfit = effectiveDress(dress, stage) === 'dressed'
    ? { items: [{ assetId: 'garment.tshirt', look: { color: '#5b6b7d' } }, { assetId: 'garment.sweatpants', look: { color: '#3b3f46' } }] }
    : { items: [] };
  quiet(c);
  return c;
}

/** Sophie: the films' preset (long hair, brown eyes), 20 to 26; Dressed: a tank top and shorts. */
export function makeSophie(t: LongFilm, dress: DressLevel, stage: Stage): CharacterEntity {
  const c = t.character('preset.sophie', { name: 'Sophie', offset: 0.7 });
  c.body = { ...c.body, age: Math.min(c.body.age, 0.15) };
  c.head = { ...c.head, eyes: BROWN_EYES };
  c.underlayer = { top: 'bralette', bottom: 'cheeky', look: { color: '#e9a3b3' } };
  const worn = effectiveDress(dress, stage);
  if (worn === 'dressed') {
    c.outfit = { items: [{ assetId: 'garment.tank', look: { color: '#f4f1ea' } }, { assetId: 'garment.shorts', look: { color: '#7d95b8' } }] };
  } else if (worn === 'underwear') c.outfit = { items: [] };
  else c.outfit = { items: [], bare: ['under_lower'] };
  quiet(c);
  return c;
}
