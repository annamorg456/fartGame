// zod schemas of sounds (SPEC §24, §24.2): synth params (P3 plus the optional SND1 controls), clip sources (synth with
// an optional chain, or a file with optional edits), sound choices, my sounds and sound groups. Every SND1 field is
// optional, so older files load unchanged (no schema bump). Shared by the timeline, the document and the app-level
// sound library file (`scene-studio-sounds`).
import { z } from 'zod';
import { MAX_CHAIN_PARTS, MAX_GAP } from '../audio/chain.ts';
import { cleanBase } from '../audio/bases/types.ts';
import { cleanFileEdits } from '../audio/effects.ts';
import { cleanSynthParams, ROOM_KINDS, SURFACE_KINDS, SYNTH_EXTRA_DEFS, SYNTH_PARAM_DEFS } from '../audio/synth.ts';

const finite = z.number().finite();

const numericKeys = [...SYNTH_PARAM_DEFS.map((d) => d.key), ...SYNTH_EXTRA_DEFS.map((d) => d.key)];

export const synthParamsSchema = z.object({
  ...Object.fromEntries(numericKeys.map((k) => [k, finite.optional()])) as Record<(typeof numericKeys)[number], z.ZodOptional<typeof finite>>,
  keepPitch: z.boolean().optional(),
  room: z.enum(ROOM_KINDS).optional(),
  surface: z.enum(SURFACE_KINDS).optional(),
}).transform((p) => cleanSynthParams(p));

const fileEdits = z.object({
  trimStart: finite.optional(),
  trimEnd: finite.optional(),
  speed: finite.optional(),
  keepPitch: z.boolean().optional(),
  pitch: finite.optional(),
  muffle: finite.optional(),
  room: z.enum(ROOM_KINDS).optional(),
  roomMix: finite.optional(),
  surface: z.enum(SURFACE_KINDS).optional(),
  volume: finite.optional(),
  fadeIn: finite.optional(),
  fadeOut: finite.optional(),
});

const chainPart = z.object({ params: synthParamsSchema, gap: z.number().min(0).max(MAX_GAP) });

export const audioSourceSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('synth'), preset: z.string().min(1), params: synthParamsSchema, seed: z.number().int().min(0),
    chain: z.array(chainPart).max(MAX_CHAIN_PARTS - 1).optional(),
    // SND2 (§24.4): the base; cleaned (unknown kinds fall back to the cartoon synth).
    base: z.unknown().optional(),
  }).transform((s) => {
    const { base, ...rest } = s;
    const clean = cleanBase(base);
    return clean ? { ...rest, base: clean } : rest;
  }),
  z.object({ type: z.literal('file'), assetId: z.string().min(1), edits: fileEdits.optional() }).transform((s) => {
    const edits = cleanFileEdits(s.edits);
    return edits ? { type: s.type, assetId: s.assetId, edits } : { type: s.type, assetId: s.assetId };
  }),
]);

export const soundChoiceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('sound'), id: z.string().min(1) }),
  z.object({ kind: z.literal('group'), id: z.string().min(1) }),
]);

const importedPath = z.string().regex(/^assets\/imported\/[0-9a-f]{8,64}\/[^/\\]+$/).refine((p) => !p.split('/').some((s) => s === '..' || s === '.'));

// B16 (SPEC §12): a static model's metadata (parts in the same folder, missing references, material slots, size).
const importedModelSchema = z.object({
  format: z.enum(['glb', 'gltf', 'fbx', 'obj']),
  parts: z.array(z.object({ name: z.string().min(1).max(260), path: importedPath, bytes: z.number().int().min(0), mime: z.string().max(100) })).max(500),
  missing: z.array(z.string().max(260)).max(500),
  materials: z.array(z.object({
    name: z.string().min(1).max(200), color: z.string().regex(/^#[0-9a-fA-F]{6}$/), roughness: z.number().min(0).max(1).optional(),
    metalness: z.number().min(0).max(1).optional(),
  })).max(1000),
  size: z.tuple([finite, finite, finite]),
  triangles: z.number().int().min(0),
  autoScale: z.number().positive().finite(),
  // B17 (SPEC §12): rigged humanoids (bone mapping) and the model's own animations.
  humanoid: z.object({
    rig: z.string().max(40), score: z.number().min(0).max(1), map: z.record(z.string().max(40), z.string().max(260)),
    bones: z.array(z.string().max(260)).max(1000), confirmed: z.boolean(),
  }).optional(),
  animations: z.array(z.object({ name: z.string().max(260), duration: z.number().min(0).max(36_000) })).max(200).optional(),
});

// P3: imported files (SPEC §14). Paths are checked like zip entries before anything reads or writes them.
export const importedFileSchema = z.object({
  id: z.string().min(1),
  // SWIM1: images (PNG/JPG) for garment looks share the storage of imported sounds. B16: models (and WebP images).
  kind: z.enum(['audio', 'image', 'model']),
  name: z.string().min(1).max(260),
  mime: z.string().max(100),
  path: importedPath,
  bytes: z.number().int().min(0),
  duration: z.number().min(0).max(36_000),
  width: z.number().int().min(1).max(65_536).optional(),
  height: z.number().int().min(1).max(65_536).optional(),
  // V1 (§31.2): a voice line's stored loudness envelope (100 Hz Float32).
  envelope: z.object({
    path: z.string().regex(/^assets\/voice\/[0-9a-f]{8,64}\.env$/), rate: z.literal(100), frames: z.number().int().min(0).max(10_000_000),
  }).optional(),
  // QR5 (§43.5): its band energies for lip sync v2 (100 Hz, 4 bands, Float32).
  bands: z.object({
    path: z.string().regex(/^assets\/voice\/[0-9a-f]{8,64}\.bands$/), rate: z.literal(100), frames: z.number().int().min(0).max(10_000_000),
  }).optional(),
  model: importedModelSchema.optional(),
  pinned: z.boolean().optional(),
});

export const mySoundSchema = z.object({
  id: z.string().min(1),
  name: z.string().max(120),
  source: audioSourceSchema,
  file: importedFileSchema.optional(),
  createdAt: z.string().optional(),
});

export const soundGroupSchema = z.object({
  id: z.string().min(1),
  name: z.string().max(120),
  items: z.array(z.object({ sound: z.string().min(1), weight: z.number().min(0).max(100) })).max(200),
  starter: z.boolean().optional(),
});
