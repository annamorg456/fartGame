// QR3 (SPEC §43.3): a character's automatic transitions (animation/polish/transitions.ts) from the raw document,
// cached per track object (Immer gives a new one on every change) with the settings and clip library they read.
// Used by the character view (derived Base blocks), AttachmentSync (root blends), the Fit layer (fades under the
// blocks) and the timeline (ghost blocks, "Convert to editable"). No React.
import { useAssets } from '../../app/assets.ts';
import { deriveTransitions, type Transition } from '../../animation/polish/transitions.ts';
import { polishOf } from '../../animation/polish/settings.ts';
import type { EntityTracks } from '../../animation/timeline/model.ts';
import type { Id, SceneDoc } from '../../document/types.ts';

interface Entry {
  key: string;
  registry: unknown;
  list: Transition[];
}

const cache = new WeakMap<EntityTracks, Entry>();
const NONE: Transition[] = [];

/** Clip length from the library (the main clip's; null when unknown). */
export function libraryClipLength(clipId: string): number | null {
  const d = useAssets.getState().registry?.get(clipId)?.clip?.duration;
  return typeof d === 'number' && d > 0 ? d : null;
}

/** The transitions of character `id` in the raw document (empty when off or without attach keys). */
export function transitionsOf(raw: SceneDoc, id: Id): Transition[] {
  const entity = raw.entities[id];
  const tracks = raw.timeline.tracks[id];
  if (entity?.kind !== 'character' || !tracks?.attachKeys || tracks.attachKeys.length < 2) return NONE;
  if (!polishOf(entity).transitions) return NONE;
  const registry = useAssets.getState().registry;
  const key = entity.pose.clipId;
  const hit = cache.get(tracks);
  if (hit && hit.key === key && hit.registry === registry) return hit.list;
  const list = deriveTransitions({ keys: tracks.attachKeys, base: tracks.layers?.base, duration: libraryClipLength, defaultClip: entity.pose.clipId });
  cache.set(tracks, { key, registry, list });
  return list;
}
