// zod schemas of P6 fart shapes (SPEC §22.6): the shape and Advanced overrides of events and placed fart effects, and
// the project's custom presets. Values are cleaned on load (out-of-range numbers clamp, unknown keys drop), so a damaged
// value never blocks a project from opening.
import { z } from 'zod';
import { PALETTE_IDS } from '../particles/params.ts';
import { sanitizeOverrides, sanitizeShape } from '../particles/shape.ts';

const finite = z.number().finite();

export const fartShapeSchema = z.object({
  size: finite.optional(), strength: finite.optional(), speed: finite.optional(), duration: finite.optional(),
  curve: z.string().optional(), sputterRate: finite.optional(), yaw: finite.optional(), pitch: finite.optional(),
  focus: finite.optional(), linger: finite.optional(), rise: finite.optional(), density: finite.optional(),
  billow: finite.optional(), colors: z.tuple([z.string(), z.string()]).optional(),
}).transform((raw) => sanitizeShape(raw as Parameters<typeof sanitizeShape>[0]));

export const paramOverridesSchema = z.record(z.string(), finite).transform((raw) => sanitizeOverrides(raw));

export const customPresetSchema = z.object({
  id: z.string().min(1),
  name: z.string().max(200),
  presetId: z.string().min(1),
  palette: z.enum(PALETTE_IDS),
  shape: fartShapeSchema,
  overrides: paramOverridesSchema.optional(),
  createdAt: z.string(),
});
