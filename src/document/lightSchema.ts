// zod schema of light entities (SPEC §34.2, LGT1). A new entity kind, so older files load unchanged; their preset
// lights are instantiated by the app after loading (`lighting.presetLights: false`).
import { z } from 'zod';
import {
  ASPECT_RANGE, INTENSITY_MAX, LIGHT_TYPES, RANGE_MAX, SPOT_ANGLE_RANGE,
} from '../rooms/lighting/lightEntity.ts';
import { MAX_KELVIN, MIN_KELVIN } from '../rooms/lighting/kelvin.ts';
import { RIG_TYPES } from '../rooms/lighting/rigs/model.ts';
import type { Entity, Id, LightEntity } from './types.ts';

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const vec3 = z.tuple([z.number(), z.number(), z.number()]);

export function lightEntitySchema<T extends z.ZodType<LightEntity['transform']>>(transform: T) {
  return z.object({
    kind: z.literal('light'),
    id: z.string().min(1),
    name: z.string(),
    transform,
    parentId: z.string().nullable(),
    visible: z.boolean(),
    locked: z.boolean(),
    type: z.enum(LIGHT_TYPES),
    on: z.boolean(),
    intensity: z.number().min(0).max(INTENSITY_MAX),
    color: z.discriminatedUnion('mode', [
      z.object({ mode: z.literal('kelvin'), kelvin: z.number().min(MIN_KELVIN).max(MAX_KELVIN) }),
      z.object({ mode: z.literal('rgb'), hex }),
    ]),
    size: z.number().min(0).max(10),
    aspect: z.number().min(ASPECT_RANGE[0]).max(ASPECT_RANGE[1]).optional(),
    range: z.number().min(0).max(RANGE_MAX),
    castShadow: z.boolean(),
    spot: z.object({
      angleDeg: z.number().min(SPOT_ANGLE_RANGE[0]).max(SPOT_ANGLE_RANGE[1]),
      penumbra: z.number().min(0).max(1),
      aimAt: z.object({ targetId: z.string().min(1), bone: z.string().min(1).optional() }).optional(),
    }).optional(),
    practical: z.object({ propId: z.string().min(1) }).optional(),
    flicker: z.object({
      amount: z.number().min(0).max(1), speed: z.number().min(0).max(60), seed: z.number().int(),
      hueK: z.number().min(0).max(5000).optional(),
    }).optional(),
    presetOwned: z.boolean(),
    presetSlot: z.enum(['sun', 'window', 'key', 'lamp']).optional(),
    presetIndex: z.number().int().min(0).optional(),
    // LGT2 (§34.3): rig membership and the dimming a rig applies to other lights. Optional: LGT1 files load unchanged.
    rig: z.object({
      id: z.string().min(1),
      type: z.enum(RIG_TYPES),
      role: z.string().min(1),
      follow: z.object({ targetId: z.string().min(1), bone: z.string().min(1).optional(), mode: z.enum(['offset', 'hand']) }).optional(),
      sweep: z.object({
        center: vec3, radius: z.tuple([z.number(), z.number()]), freq: z.tuple([z.number(), z.number()]), phase: z.number(),
      }).optional(),
    }).optional(),
    rigDim: z.object({ rigId: z.string().min(1), factor: z.number().min(0).max(1) }).optional(),
  });
}

/** Drops a light's aim target and practical link when their item is gone (or is the light itself). */
export function dropMissingLightLinks(light: LightEntity, entities: Readonly<Record<Id, Entity>>): void {
  const aim = light.spot?.aimAt;
  if (light.spot && aim && (!entities[aim.targetId] || aim.targetId === light.id)) delete light.spot.aimAt;
  // LGT2: a rig light whose follow target is gone stays where it is relative to the world origin (its offset).
  if (light.rig?.follow && (!entities[light.rig.follow.targetId] || light.rig.follow.targetId === light.id)) delete light.rig.follow;
  if (light.practical && entities[light.practical.propId]?.kind !== 'prop') {
    delete light.practical;
    if (light.type === 'practical') light.type = 'point';
  }
}
