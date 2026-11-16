// Blanket tracks (SPEC §28.2, BL1): cover, fold, both side lifts and wrinkles key on the timeline ('blanket.<param>').
// The blanket shape is a pure function of these values, sampled at the frame being drawn. All rows show, keyed or not.
import { BLANKET_PARAM_DEFS, clampBlanketParam } from '../../../blanket/model.ts';
import type { Entity } from '../../../document/types.ts';
import type { TimelineParam } from '../params.ts';

export const BLANKET_PARAMS: readonly TimelineParam[] = BLANKET_PARAM_DEFS.map((d): TimelineParam => ({
  id: `blanket.${d.key}`, label: d.label, entity: 'blanket', unit: '', interp: 'linear',
  get: (e: Entity) => (e.kind === 'blanket' ? e[d.key] : null),
  set: (e: Entity, v: number) => {
    if (e.kind === 'blanket') e[d.key] = clampBlanketParam(d.key, v);
  },
}));
