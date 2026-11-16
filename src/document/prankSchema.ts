// zod schema of prank prop settings (SPEC §23, P4): an optional field on props, so older files load unchanged.
import { z } from 'zod';
import { PRANK_KINDS, PRANK_SOCKETS, SPRAY_DURATION_RANGE } from '../interaction/pranks/model.ts';
import { dropMissingTargets, FIT_OFFSET_RANGE, FIT_SCALE_RANGE, HOSE_LENGTH_RANGE, HOSE_SPEED_RANGE } from '../interaction/pranks/gasMask/model.ts';
import { LEASH_LENGTH_RANGE, LEASH_LINK_RANGE } from '../interaction/pranks/leash/model.ts';
import { PALETTE_IDS } from '../particles/params.ts';
import type { Entity, Id, PropEntity } from './types.ts';

const vec3 = z.tuple([z.number(), z.number(), z.number()]);

/** P7 (§23.8): where a hose end is attached from a key on. */
const hoseTargetSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('bone'), characterId: z.string().min(1), bone: z.string().min(1), offset: vec3 }),
  z.object({ type: z.literal('object'), id: z.string().min(1), offset: vec3 }),
  z.object({ type: z.literal('free') }),
]);

const gasMaskSchema = z.object({
  endId: z.string().min(1).nullable(),
  hoseLength: z.number().min(HOSE_LENGTH_RANGE[0]).max(HOSE_LENGTH_RANGE[1]),
  speed: z.number().min(HOSE_SPEED_RANGE[0]).max(HOSE_SPEED_RANGE[1]),
  translucent: z.boolean(),
  offAt: z.number().min(0).nullable(),
  fit: z.object({
    up: z.number().min(FIT_OFFSET_RANGE[0]).max(FIT_OFFSET_RANGE[1]),
    forward: z.number().min(FIT_OFFSET_RANGE[0]).max(FIT_OFFSET_RANGE[1]),
    scale: z.number().min(FIT_SCALE_RANGE[0]).max(FIT_SCALE_RANGE[1]),
  }),
  // §49.3: put on at a time (absent or null = worn from the start) and where it is carried before that.
  onAt: z.number().min(0).nullable().optional(),
  carry: z.array(z.object({ t: z.number().min(0), target: hoseTargetSchema })).optional(),
});

const hoseEndSchema = z.object({
  maskId: z.string().min(1),
  keys: z.array(z.object({ t: z.number().min(0), target: hoseTargetSchema })),
});

/** §49.4: the leash's lead and link lengths and its handle keys (the hose end's targets). */
const leashSchema = z.object({
  length: z.number().min(LEASH_LENGTH_RANGE[0]).max(LEASH_LENGTH_RANGE[1]),
  linkLength: z.number().min(LEASH_LINK_RANGE[0]).max(LEASH_LINK_RANGE[1]),
  keys: z.array(z.object({ t: z.number().min(0), target: hoseTargetSchema })),
});

export const prankSettingsSchema = z.object({
  kind: z.enum(PRANK_KINDS),
  presetId: z.string().min(1),
  palette: z.enum(PALETTE_IDS),
  sizeScale: z.number().min(0.25).max(4),
  sound: z.string().min(1).nullable(),
  soundGroup: z.string().min(1).optional(),
  seed: z.number().int().min(0),
  autoTrigger: z.boolean(),
  hidden: z.boolean(),
  seat: z.object({ targetId: z.string().min(1), anchor: z.string().min(1) }).nullable(),
  holder: z.object({ characterId: z.string().min(1), socket: z.enum(PRANK_SOCKETS) }).nullable(),
  sprayDuration: z.number().min(SPRAY_DURATION_RANGE[0]).max(SPRAY_DURATION_RANGE[1]),
  mask: gasMaskSchema.optional(),
  hose: hoseEndSchema.optional(),
  leash: leashSchema.optional(),
});

/** A cushion whose furniture is gone lies free; a held prop whose character is gone is dropped where it was. */
export function dropMissingPrankLinks(prop: PropEntity, entities: Readonly<Record<Id, Entity>>): void {
  const prank = prop.prank;
  if (!prank) return;
  if (prank.seat && entities[prank.seat.targetId]?.kind !== 'prop') prank.seat = null;
  if (prank.holder && entities[prank.holder.characterId]?.kind !== 'character') prank.holder = null;
  // P7: a mask whose hose end is gone keeps a dangling hose; hose keys on removed items become free keys.
  if (prank.mask?.endId && entities[prank.mask.endId]?.kind !== 'prop') prank.mask.endId = null;
  if (prank.hose) prank.hose.keys = dropMissingTargets(prank.hose.keys, (id) => entities[id] !== undefined);
  // §49.3: carry keys of a mask on removed items become free keys.
  if (prank.mask?.carry) prank.mask.carry = dropMissingTargets(prank.mask.carry, (id) => entities[id] !== undefined);
  // §49.4: leash handle keys on removed items become free keys.
  if (prank.leash) prank.leash.keys = dropMissingTargets(prank.leash.keys, (id) => entities[id] !== undefined);
}
