// Follow-up #44: where a character is at a scene time, from the document (its attach key then, else its attachment)
// and the manifest: the armrests of the seat (the anchor's `armrests`), a head inside a head box (the anchor's
// `headInside`) and a body inside a hollow prop (reactions/enclosure.ts: crouch or sit inside, head through hole).
// The life plan gates fidgets with it, the talk gestures and Chaos keep arm and face motion out of boxes, and the
// character view limits a boxed head's yaw. Document and manifest data only, never the Fit's lazily measured
// supports, so plans stay deterministic (renders). No React.
import { useAssets } from '../../app/assets.ts';
import type { FidgetPlace } from '../../animation/life/pool.ts';
import { enclosureAt as reactionEnclosure } from '../../animation/reactions/enclosure.ts';
import { sampleStep } from '../../animation/timeline/sample.ts';
import type { AssetEntry } from '../../assets/manifest.ts';
import type { CharacterEntity, Id, SceneDoc } from '../../document/types.ts';
import type { AnchorDef } from '../../interaction/anchors.ts';
import type { Attachment } from '../../interaction/attachment/model.ts';
import { anchorOf } from '../anchors/anchorWorld.ts';

/** What encloses a character: its head (a head box) or its body (inside a hollow prop), else null. */
export type Enclosure = 'head' | 'body' | null;

const assetOf = (id: string): AssetEntry | undefined => useAssets.getState().registry?.get(id);

/** The character's attachment at scene time t: its attach key then, else its own. */
export function attachmentAt(raw: SceneDoc, entity: CharacterEntity, t: number): Attachment | null {
  const keyed = sampleStep(raw.timeline.tracks[entity.id]?.attachKeys, t);
  return keyed ? keyed.attachment : entity.attachment;
}

/** Sides of a seat anchor with an armrest (the manifest's `armrests`; none when absent or unknown). */
export function armrestsOf(anchor: AnchorDef | null): Array<'l' | 'r'> {
  return anchor?.armrests ?? [];
}

/** Where a character is for its fidgets at scene time t (armrests at its seat, its head in a box). */
export function fidgetPlaceAt(raw: SceneDoc, entity: CharacterEntity, t: number): FidgetPlace {
  const attachment = attachmentAt(raw, entity, t);
  const anchor = attachment ? anchorOf(raw, attachment) : null;
  return { armrests: armrestsOf(anchor), headInside: anchor?.headInside === true };
}

/** What encloses a character at scene time t (its head in a head box, its body in a hollow prop), else null. */
export function enclosureAt(raw: SceneDoc, id: Id, t: number): Enclosure {
  return reactionEnclosure(raw, id, t, assetOf);
}
