// Emitter tracks (SPEC §22.2, P1): every numeric emitter parameter is keyable ('emitter.<param>'). The particles stay
// a pure function of t: keyed values are sampled at the frame being drawn. Rows show for keyed params plus opacity
// (and fog density for fog), so a group stays short; Auto key adds the row of any param edited.
import type { Entity } from '../../../document/types.ts';
import { PARAM_DEFS } from '../../../particles/params.ts';
import type { TimelineParam } from '../params.ts';

const unitOf = (unit: string): TimelineParam['unit'] => (unit === 'm' ? 'm' : unit === '°' ? 'deg' : '');

export const EMITTER_PARAMS: readonly TimelineParam[] = PARAM_DEFS.map((d): TimelineParam => ({
  id: `emitter.${d.key}`, label: d.label, entity: 'emitter', unit: unitOf(d.unit), interp: d.key === 'count' ? 'step' : 'linear',
  get: (e: Entity) => (e.kind === 'emitter' ? e.params[d.key] : null),
  set: (e: Entity, v: number) => {
    if (e.kind === 'emitter') e.params[d.key] = d.key === 'count' ? Math.round(Math.min(d.max, Math.max(d.min, v))) : Math.min(d.max, Math.max(d.min, v));
  },
}));

/** Emitter param rows shown without keys. */
export function defaultEmitterRows(entity: Entity): string[] {
  if (entity.kind !== 'emitter') return [];
  return entity.params.effect === 'fog' ? ['emitter.opacity', 'emitter.fogDensity'] : ['emitter.opacity'];
}
