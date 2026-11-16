// Stack commands (SPEC §29.2, S2): one compound command applies a stack plan in one undo step: new characters (a
// preset or "Add to stack"), the planned attachments, poses and free-standing spots (presets, reorder, removal,
// "Convert top to lying", Reroll), and the removed characters last (delete with re-snap). A plan that would make a
// loop or put two characters on one anchor is refused; a removal then still happens (as a plain delete).
import { STANDING_IDLE_CLIP } from '../../interaction/attachment/model.ts';
import { clampSway, DEFAULT_SWAY, type StackSway } from '../../stacking/sway.ts';
import { type StackChange, validChanges } from '../../stacking/reorder.ts';
import type { Command } from '../store.ts';
import type { CharacterEntity, Id } from '../types.ts';
import { addEntity, removeEntities } from './entities.ts';

/**
 * S3 (§29.5, §29.7): the sway settings of a stack (on its base; `null` = back to the defaults) and its squished-bottom
 * struggle toggle. Slider drags coalesce.
 */
export const setStackSettings: Command<{ id: Id; sway?: Partial<StackSway> | null; struggle?: boolean; coalesce?: string }> = {
  type: 'stack/settings',
  label: ({ sway, struggle }) => (struggle !== undefined && sway === undefined ? (struggle ? 'Squished bottom struggles' : 'Squished bottom keeps still') : 'Change stack sway'),
  coalesceKey: ({ coalesce }) => coalesce,
  apply: (doc, { id, sway, struggle }) => {
    const e = doc.entities[id];
    if (e?.kind !== 'character') return;
    if (sway === null) delete e.stackSway;
    else if (sway) e.stackSway = clampSway({ ...(e.stackSway ?? DEFAULT_SWAY), ...sway });
    if (struggle === true) delete e.stackStruggle;
    else if (struggle === false) e.stackStruggle = false;
  },
};

export interface RestackPayload {
  changes: StackChange[];
  add?: CharacterEntity[];
  remove?: Id[];
  label: string;
}

export const restack: Command<RestackPayload> = {
  type: 'stack/restack',
  label: ({ label }) => label,
  apply: (doc, { changes, add, remove }) => {
    for (const c of add ?? []) if (!doc.entities[c.id]) addEntity.apply(doc, { entity: c });
    const doomed = new Set(remove ?? []);
    const view = { entities: Object.fromEntries(Object.entries(doc.entities).filter(([id]) => !doomed.has(id))) };
    if (validChanges(view, changes)) {
      for (const change of changes) {
        const entity = doc.entities[change.id];
        if (entity?.kind !== 'character' || doomed.has(change.id)) continue;
        const clipId = change.clipId.startsWith('clip.') ? change.clipId : entity.attachment?.clipId ?? entity.pose.clipId;
        if (change.attachment) {
          entity.attachment = { ...structuredClone(change.attachment), clipId };
        } else {
          entity.attachment = null;
          const p = change.position;
          if (p && p.every((v) => Number.isFinite(v))) entity.transform.position = [p[0], p[1], p[2]];
          const r = change.rotationDeg;
          if (r && r.every((v) => Number.isFinite(v))) entity.transform.rotationDeg = [r[0], r[1], r[2]];
        }
        entity.pose.clipId = clipId || STANDING_IDLE_CLIP;
      }
    }
    if (doomed.size > 0) removeEntities.apply(doc, { ids: [...doomed] });
  },
};
