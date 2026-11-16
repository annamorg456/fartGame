// The fart rule (follow-up #31): only women fart. Fart markers go only on female characters (the Fart button, T, the
// Events row "+", the reaction menu); shipped templates are checked by the template generator and a unit test, which
// also count a whoopee cushion going off under a man (it reads as his fart). Prank props (sprays, a cushion pressed
// by hand) are not farts. Projects saved before this rule keep their markers. Pure: no React, no scene graph.
import type { Entity, Id, SceneDoc } from '../../document/types.ts';
import { type ClipLookup, deriveEvents } from './derivedEvents.ts';

/** Shown when a fart was asked for on men only. */
export const FART_RULE_NOTE = 'Only women fart in Scene Studio: pick a female character.';

/** True for a female character (built-in, imported or any later kind with a sex). */
export function canFart(entity: Entity | undefined): boolean {
  return entity?.kind === 'character' && entity.source.sex === 'female';
}

/** The characters of `ids` that may fart, in order. */
export function farters(doc: SceneDoc, ids: readonly Id[]): Id[] {
  return ids.filter((id) => canFart(doc.entities[id]));
}

/** Every fart a man makes in a document: his fart markers and cushions that go off under him (with `clips`). */
export function maleFarts(doc: SceneDoc, clips?: ClipLookup): string[] {
  const out: string[] = [];
  const isMan = (id: Id): boolean => {
    const e = doc.entities[id];
    return e?.kind === 'character' && !canFart(e);
  };
  for (const [id, tracks] of Object.entries(doc.timeline.tracks)) {
    if (!isMan(id)) continue;
    for (const event of tracks.events ?? []) if (event.kind === 'fart') out.push(`${doc.entities[id]?.name ?? id} farts at ${event.t} s`);
  }
  if (clips) {
    for (const d of deriveEvents(doc, clips)) {
      if (isMan(d.characterId)) out.push(`${doc.entities[d.characterId]?.name ?? d.characterId} sits on a whoopee cushion at ${d.t.toFixed(2)} s`);
    }
  }
  return out;
}
