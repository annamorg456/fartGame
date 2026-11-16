// Follow-up #44: where a character is shut in a hollow prop at a scene time (the BOX1 boxes, the head boxes of
// follow-up #41), so reactions keep their hands off a face inside a box and their trunk still inside one (pool.ts
// `Enclosure`): 'head' when its attach anchor keeps only the head inside (lying with the head in a head box), 'body'
// when it is shut inside (crouched in a lidded box, or sitting in it with the head out through the lid hole). An open
// container (a bathtub, a paddling pool, an open carton: no lid hole) shuts nobody in: the chest, arms and face are
// above its rim. Pure: the document, the time and the asset lookup.
import type { AssetEntry } from '../../assets/manifest.ts';
import type { Id, SceneDoc } from '../../document/types.ts';
import { containerOf } from '../../interaction/attachment/containerGas.ts';
import type { Attachment } from '../../interaction/attachment/model.ts';
import { sampleStep } from '../timeline/sample.ts';
import type { Enclosure } from './pool.ts';

/** A character's attachment at scene time `t`: its attach step key there, else its own. */
export function attachmentAt(doc: SceneDoc, characterId: Id, t: number): Attachment | null {
  const character = doc.entities[characterId];
  if (character?.kind !== 'character') return null;
  const keyed = sampleStep(doc.timeline.tracks[characterId]?.attachKeys, t);
  return keyed ? keyed.attachment : character.attachment;
}

/** A hollow prop with a lid (the BOX1 and head boxes: a hole on top for the head); open containers have none. */
export const lidded = (entry: AssetEntry | undefined): boolean => !!entry?.openings?.some((o) => o.face === 'top');

/** How a character is shut in a hollow prop at `t` (null: it is not, or the prop is open). */
export function enclosureAt(doc: SceneDoc, characterId: Id, t: number, asset: (id: string) => AssetEntry | undefined): Enclosure | null {
  const attachment = attachmentAt(doc, characterId, t);
  if (attachment?.target.type !== 'object') return null;
  const prop = doc.entities[attachment.target.id];
  const entry = prop?.kind === 'prop' ? asset(prop.assetId) : undefined;
  if (entry?.anchors?.find((a) => a.id === attachment.anchor)?.headInside) return 'head';
  if (!lidded(entry)) return null;
  if (attachment.pose === 'crouch-inside') return 'body';
  return containerOf(doc, characterId, t, asset) ? 'body' : null;
}
