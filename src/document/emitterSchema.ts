// zod schema of emitter entities (SPEC §22.2, P1). A new entity kind, so older files load unchanged.
import { z } from 'zod';
import {
  DURATION_RANGE, EMITTER_EFFECTS, PALETTE_IDS, PARAM_DEFS, RATE_RANGE, type NumericParamKey,
} from '../particles/params.ts';
import { fartShapeSchema } from './shapeSchema.ts';
import type { EmitterEntity, Entity, Id } from './types.ts';

const finite = z.number().finite();
const vec3 = z.tuple([finite, finite, finite]);

const numericShape = Object.fromEntries(PARAM_DEFS.map((d) => [d.key, z.number().min(d.min).max(d.max)])) as Record<NumericParamKey, z.ZodNumber>;

export const emitterParamsSchema = z.object({
  effect: z.enum(EMITTER_EFFECTS),
  palette: z.enum(PALETTE_IDS),
  direction: vec3,
  ...numericShape,
});

export const emissionModeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('burst') }),
  z.object({
    type: z.literal('continuous'),
    rate: z.number().min(RATE_RANGE[0]).max(RATE_RANGE[1]),
    duration: z.number().min(DURATION_RANGE[0]).max(DURATION_RANGE[1]),
  }),
]);

export function emitterEntitySchema<T extends z.ZodType<EmitterEntity['transform']>>(transform: T) {
  return z.object({
    kind: z.literal('emitter'),
    id: z.string().min(1),
    name: z.string(),
    transform,
    parentId: z.string().nullable(),
    visible: z.boolean(),
    locked: z.boolean(),
    presetId: z.string().min(1),
    params: emitterParamsSchema,
    mode: emissionModeSchema,
    attach: z.discriminatedUnion('type', [
      z.object({ type: z.literal('world') }),
      z.object({ type: z.literal('bone'), characterId: z.string().min(1), bone: z.string().min(1), offset: vec3 }),
      z.object({ type: z.literal('prop'), propId: z.string().min(1), socket: z.string() }),
    ]),
    seed: z.number().int(),
    start: z.number().min(0).max(3600),
    // P6: placed fart effects carry a shape too (absent = neutral).
    shape: fartShapeSchema.optional(),
  });
}

/** An emitter whose character or prop is gone stays where it is, in the world. */
export function dropMissingEmitterLinks(emitter: EmitterEntity, entities: Readonly<Record<Id, Entity>>): void {
  const a = emitter.attach;
  if (a.type === 'bone' && entities[a.characterId]?.kind !== 'character') emitter.attach = { type: 'world' };
  else if (a.type === 'prop' && entities[a.propId]?.kind !== 'prop') emitter.attach = { type: 'world' };
}
