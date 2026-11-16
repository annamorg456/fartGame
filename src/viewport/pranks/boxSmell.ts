// Follow-up #33 (SPEC §37.3): the derived stink faces of a character in a prank box (interaction/pranks/boxSmell.ts),
// for CharacterView. Cached per character until the document's tracks, entities or duration or the asset registry
// change, and the same object while the result is unchanged, so the character's timeline is not re-set. No React.
import { useAssets } from '../../app/assets.ts';
import type { ClipBlock, TimelineLayer } from '../../animation/timeline/model.ts';
import type { Id, SceneDoc } from '../../document/types.ts';
import { boxSmellBlocks } from '../../interaction/pranks/boxSmell.ts';

type Layers = Partial<Record<TimelineLayer, readonly ClipBlock[]>>;

interface Entry {
  tracks: unknown;
  entities: unknown;
  duration: number;
  registry: unknown;
  key: string;
  value: Layers | null;
}

const cache = new Map<Id, Entry>();

export function boxSmellOf(doc: SceneDoc, id: Id): Layers | null {
  const registry = useAssets.getState().registry;
  const hit = cache.get(id);
  if (hit && hit.tracks === doc.timeline.tracks && hit.entities === doc.entities && hit.duration === doc.timeline.duration && hit.registry === registry) {
    return hit.value;
  }
  const fresh = registry ? boxSmellBlocks(doc, id, (assetId) => registry.get(assetId)) : null;
  const key = JSON.stringify(fresh);
  const value = hit && hit.key === key ? hit.value : fresh;
  cache.set(id, { tracks: doc.timeline.tracks, entities: doc.entities, duration: doc.timeline.duration, registry, key, value });
  return value;
}
