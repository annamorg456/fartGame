// ANIME4 (SPEC §46.5): per-object Anime style overrides (`styleOverrides.outline`: mode, thickness ×, colour) on
// characters, props and blankets. One undo step per change; slider drags coalesce per field. Defaults are stored as
// absent, so an object set back to Auto keeps the document it had.
import { applyOutlinePatch, type OutlineOverridePatch } from '../../style/outline.ts';
import type { Command } from '../store.ts';
import type { Id } from '../types.ts';
import { plain } from './timeline/keys.ts';

export const setStyleOverrides: Command<{ ids: Id[]; outline: OutlineOverridePatch | null; coalesce?: string }> = {
  type: 'entity/setStyleOverrides',
  label: ({ outline }) => (outline === null ? 'Reset the Anime outline' : 'Change the Anime outline'),
  coalesceKey: ({ ids, coalesce }) => (coalesce ? `style-overrides:${ids.join(',')}:${coalesce}` : undefined),
  apply: (doc, { ids, outline }) => {
    for (const id of ids) {
      const entity = doc.entities[id];
      if (!entity || (entity.kind !== 'character' && entity.kind !== 'prop' && entity.kind !== 'blanket')) continue;
      const next = applyOutlinePatch(entity.styleOverrides === undefined ? undefined : plain(entity.styleOverrides), outline);
      if (next) entity.styleOverrides = next;
      else delete entity.styleOverrides;
    }
  },
};
