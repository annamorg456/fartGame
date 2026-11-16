// Which document changes need the loading screen (SPEC §20.2). Pure: compares two documents. Heavy changes load
// models and textures or change the set of lights; the latter recompiles every material in three.js (the light setup
// is part of each shader program), which used to freeze the editor for seconds.
import type { SceneDoc } from '../../document/types.ts';

/** Light setup as three.js sees it: the type, shadow and visibility of every light. */
function lightSignature(doc: SceneDoc): string {
  const parts: string[] = [];
  for (const id of doc.order) {
    const e = doc.entities[id];
    if (e?.kind === 'light') parts.push(`${e.type}:${e.castShadow ? 1 : 0}:${e.visible ? 1 : 0}`);
  }
  return parts.sort().join('|');
}

function characterIds(doc: SceneDoc): Set<string> {
  const ids = new Set<string>();
  for (const id of doc.order) if (doc.entities[id]?.kind === 'character') ids.add(id);
  return ids;
}

/** Entities added at once that count as "loading a scene" (templates, pasted groups). */
const MANY_NEW_ENTITIES = 5;

/** The loading screen's title for the change from `prev` to `next`, or null when it is light enough to show at once. */
export function heavyChange(prev: SceneDoc, next: SceneDoc): string | null {
  if (prev === next) return null;
  if (prev.room?.assetId !== next.room?.assetId) return next.room ? 'Loading room' : 'Removing room';
  if (prev.lighting.presetId !== next.lighting.presetId) return 'Changing lighting';
  const added = next.order.filter((id) => prev.entities[id] === undefined).length;
  if (added >= MANY_NEW_ENTITIES) return 'Loading scene';
  const before = characterIds(prev);
  for (const id of characterIds(next)) if (!before.has(id)) return 'Loading characters';
  if (prev.entities !== next.entities && lightSignature(prev) !== lightSignature(next)) return 'Updating lights';
  return null;
}
