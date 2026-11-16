// Contact fix layer commands (SPEC §41, CLIP1). A Fix clipping run writes every character's layer in one command (one
// undo step); the layer's switch and strength (coalesced while dragging) and Remove are commands too.
import type { ContactFixLayer } from '../../interaction/contacts/layer.ts';
import { cleanLayer } from '../../interaction/contacts/layer.ts';
import type { Command } from '../store.ts';
import type { Id } from '../types.ts';
import { pruneTracks, tracksOf } from './timeline/keys.ts';

/** Writes (or, with null, removes) the Contact fix layer of each character. */
export const setContactFix: Command<{ layers: Record<Id, ContactFixLayer | null>; label?: string }> = {
  type: 'contacts/setFix',
  label: ({ label }) => label ?? 'Fix clipping',
  apply: (doc, { layers }) => {
    for (const [id, layer] of Object.entries(layers)) {
      if (doc.entities[id]?.kind !== 'character') continue;
      if (layer) {
        tracksOf(doc, id).contactFix = cleanLayer(layer);
      } else if (doc.timeline.tracks[id]?.contactFix) {
        delete doc.timeline.tracks[id].contactFix;
        pruneTracks(doc, id);
      }
    }
  },
};

/** Switches the layer on or off and sets its strength (0–1). */
export const patchContactFix: Command<{ ids: Id[]; enabled?: boolean; strength?: number }> = {
  type: 'contacts/patchFix',
  label: ({ enabled, strength }) => (strength !== undefined ? 'Contact fix strength' : enabled ? 'Contact fix on' : 'Contact fix off'),
  coalesceKey: ({ ids, strength }) => (strength !== undefined ? `contact-fix-strength:${ids.join(',')}` : undefined),
  apply: (doc, { ids, enabled, strength }) => {
    for (const id of ids) {
      const layer = doc.timeline.tracks[id]?.contactFix;
      if (!layer) continue;
      if (enabled !== undefined) layer.enabled = enabled;
      if (strength !== undefined && Number.isFinite(strength)) layer.strength = Math.min(1, Math.max(0, strength));
    }
  },
};
