// QR7 (SPEC §43.7): how characters react to smells (Behaviour → Smell): on/off, personality, sensitivity. One command;
// slider drags coalesce. Writing the defaults back removes the field so files stay small.
import type { Command } from '../store.ts';
import type { Id } from '../types.ts';
import { type SmellProfile, smellProfileOf, storedSmellProfile } from '../../animation/reactions/settings.ts';

export const setSmellProfile: Command<{ ids: Id[]; smell: Partial<SmellProfile>; coalesce?: string; label?: string }> = {
  type: 'character/smell',
  label: ({ label }) => label ?? 'Change smell reactions',
  coalesceKey: ({ coalesce }) => coalesce,
  apply: (doc, { ids, smell }) => {
    for (const id of ids) {
      const entity = doc.entities[id];
      if (entity?.kind !== 'character') continue;
      const next = storedSmellProfile({ ...smellProfileOf(entity), ...smell });
      if (next) entity.smell = next;
      else delete entity.smell;
    }
  },
};
