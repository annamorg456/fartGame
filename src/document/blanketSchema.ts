// zod schema of blanket entities (SPEC §28.2, BL1). A new entity kind, so older files load unchanged.
import { z } from 'zod';
import { FABRICS } from '../blanket/fabrics.ts';
import { styleOverridesSchema } from '../style/outline.ts';
import { COVER_MAX, CUTAWAY_SIDES, type CutawaySide, DEFAULT_LEAK } from '../blanket/model.ts';
import type { FabricId } from '../blanket/fabrics.ts';
import type { BlanketEntity, Entity, Id } from './types.ts';

const unit = z.number().min(0).max(1);

export function blanketEntitySchema<T extends z.ZodType<BlanketEntity['transform']>>(transform: T) {
  return z.object({
    kind: z.literal('blanket'),
    id: z.string().min(1),
    name: z.string(),
    transform,
    parentId: z.string().nullable(),
    visible: z.boolean(),
    locked: z.boolean(),
    cover: z.number().min(0).max(COVER_MAX),
    fold: unit,
    sideLiftL: unit,
    sideLiftR: unit,
    wrinkle: unit,
    seed: z.number().int(),
    // BL3: older files have no leak (the default 0.1).
    leak: unit.default(DEFAULT_LEAK),
    // S3: absent = the bodies stacked on the bed's characters lie on top of the blanket (CLIP2).
    overPile: z.boolean().optional(),
    // BLQ1: the baked cloth starts flat above the bed and falls at frame 0 (test scenes; absent = settled shape).
    dropIn: z.boolean().optional(),
    // BLQ2: fabric preset, tucked edges and the top sheet (absent = the support's default, none, none).
    fabric: z.enum(FABRICS.map((f) => f.id) as [FabricId, ...FabricId[]]).optional(),
    tuck: z.object({ l: z.boolean(), r: z.boolean(), foot: z.boolean() }).optional(),
    sheet: z.boolean().optional(),
    // §49.2 (follow-up #45): the cloth bake window's start (scene s), the cutaway and its side (absent = 0, 0, 'r').
    bakeFrom: z.number().min(0).max(3600).optional(),
    cutaway: unit.optional(),
    cutawaySide: z.enum(CUTAWAY_SIDES as [CutawaySide, ...CutawaySide[]]).optional(),
    look: z.object({
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
      textureId: z.string().min(1).nullable(),
    }),
    // ANIME4 (SPEC §46.5): per-object Anime style overrides (optional, no schema bump).
    styleOverrides: styleOverridesSchema.optional(),
  });
}

/** True when a blanket still lies on a prop (its bed); blankets whose bed is gone are dropped with it. */
export function blanketHasBed(blanket: BlanketEntity, entities: Readonly<Record<Id, Entity>>): boolean {
  return blanket.parentId !== null && entities[blanket.parentId]?.kind === 'prop';
}
