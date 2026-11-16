// Per-prop material overrides (SPEC §9.3): keyed by the asset's material slot ("fabric", "main", "accent"…).
import type { Command } from '../store.ts';
import type { Id, MaterialOverride } from '../types.ts';

export const setMaterialOverride: Command<{
  ids: Id[];
  slot: string;
  /** Fields to set; `null` resets the slot to the asset's own look. */
  override: Partial<MaterialOverride> | null;
  coalesce?: string;
}> = {
  type: 'prop/material',
  label: ({ override }) => (override === null ? 'Reset material' : override.textureId !== undefined ? 'Change fabric' : 'Recolor'),
  coalesceKey: ({ coalesce }) => coalesce,
  apply: (doc, { ids, slot, override }) => {
    for (const id of ids) {
      const entity = doc.entities[id];
      if (!entity || entity.kind !== 'prop') continue;
      if (override === null) {
        delete entity.materials[slot];
        continue;
      }
      const next: MaterialOverride = { ...(entity.materials[slot] ?? {}), ...override };
      for (const key of Object.keys(next) as Array<keyof MaterialOverride>) if (next[key] === undefined) delete next[key];
      entity.materials[slot] = next;
    }
  },
};
