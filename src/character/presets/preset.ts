// Character presets (SPEC §5, brief §4.7, B11): a saved look (sex, body, head, hair, outfit) with a name and a short
// description. The 20 shipped presets live in src/data/characters/*.json; user presets live in IndexedDB and travel
// as JSON files. Pure data and functions (unit-tested in presets.test.ts); no React, no store.
import { z } from 'zod';
import { createCharacter, DEFAULT_BODY_PARAMS, DEFAULT_HAIR_PARAMS, DEFAULT_HEAD_PARAMS } from '../../document/factory.ts';
import { bodyParamsSchema, hairParamsSchema, headParamsSchema, outfitStateSchema, underlayerParamsSchema } from '../../document/schema.ts';
import type { BodyParams, CharacterEntity, HairParams, HeadParams, Id, OutfitState, UnderlayerParams, Vec3 } from '../../document/types.ts';
import type { Sex } from '../body/params.ts';
import { SHAPE_KEYS } from '../body/sliders.ts';

export interface CharacterPreset {
  /** 'preset.<slug>' for shipped presets, 'user.<id>' for user presets. */
  id: string;
  name: string;
  description: string;
  sex: Sex;
  body: BodyParams;
  head: HeadParams;
  hair: HairParams;
  outfit: OutfitState;
  /** SWIM2 (SPEC §40.4): underlayer styles and look; absent = the defaults. */
  underlayer?: UnderlayerParams;
  /** User presets only (ISO dates). */
  createdAt?: string;
  updatedAt?: string;
}

/** The look of a preset: what a thumbnail shows and what the hash covers. */
export type PresetLook = Pick<CharacterPreset, 'sex' | 'body' | 'head' | 'hair' | 'outfit' | 'underlayer'>;

export const SHIPPED_PREFIX = 'preset.';
export const USER_PREFIX = 'user.';
export const PRESET_FILE_FORMAT = 'scene-studio-presets';
export const PRESET_FILE_VERSION = 1;

// Shipped JSON lists only the body and head values that differ from the neutral defaults; everything else is filled in.
const presetInput = z.object({
  id: z.string().regex(/^(preset|user)\.[a-z0-9_-]+$/i),
  name: z.string().trim().min(1).max(60),
  description: z.string().max(400).default(''),
  sex: z.enum(['female', 'male']),
  body: bodyParamsSchema.partial().default({}),
  head: headParamsSchema.partial().default({}),
  hair: hairParamsSchema.optional(),
  outfit: outfitStateSchema.default({ items: [] }),
  underlayer: underlayerParamsSchema.optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});

export type PresetInput = z.input<typeof presetInput>;

/** Validates one preset (shipped JSON or an imported file) and fills the defaults. Throws a readable error. */
export function parsePreset(value: unknown): CharacterPreset {
  const result = presetInput.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error(`Invalid preset${issue ? ` (${issue.path.join('.') || 'root'}: ${issue.message})` : ''}`);
  }
  const p = result.data;
  const preset: CharacterPreset = {
    id: p.id,
    name: p.name,
    description: p.description,
    sex: p.sex,
    body: { ...DEFAULT_BODY_PARAMS, ...p.body },
    head: { ...(structuredClone(DEFAULT_HEAD_PARAMS) as HeadParams), ...p.head },
    hair: p.hair ? { ...p.hair } : { ...DEFAULT_HAIR_PARAMS[p.sex] },
    outfit: {
      items: p.outfit.items.map((i) => (i.look ? { assetId: i.assetId, look: structuredClone(i.look) } : { assetId: i.assetId })),
      // SWIM1: the matching-set toggle travels with the preset.
      ...(p.outfit.matchingSet ? { matchingSet: true } : {}),
    },
  };
  if (p.underlayer) preset.underlayer = structuredClone(p.underlayer);
  if (p.createdAt) preset.createdAt = p.createdAt;
  if (p.updatedAt) preset.updatedAt = p.updatedAt;
  return preset;
}

/** A new character entity wearing the preset's look (standing idle, free-standing; the caller places it). */
export function characterFromPreset(preset: CharacterPreset, id: Id, name: string, position: Vec3 = [0, 0, 0], poseOffset = 0): CharacterEntity {
  const entity = createCharacter(id, preset.sex, name, position, poseOffset);
  entity.body = { ...preset.body };
  entity.head = structuredClone(preset.head);
  entity.hair = { ...preset.hair };
  entity.outfit = structuredClone(preset.outfit);
  if (preset.underlayer) entity.underlayer = structuredClone(preset.underlayer);
  return entity;
}

/** A user preset from a character's current look ("Save as preset"). */
export function presetFromCharacter(entity: CharacterEntity, id: string, name: string, now: string, description = ''): CharacterPreset {
  return {
    id, name: name.trim() || entity.name, description, sex: entity.source.sex,
    body: { ...entity.body }, head: structuredClone(entity.head), hair: { ...entity.hair },
    outfit: structuredClone(entity.outfit), ...(entity.underlayer ? { underlayer: structuredClone(entity.underlayer) } : {}),
    createdAt: now, updatedAt: now,
  };
}

export function isShippedPreset(id: string): boolean {
  return id.startsWith(SHIPPED_PREFIX);
}

/**
 * The look part of a preset (thumbnails, hashing). BODY2 shaping sliders at 0 are left out, so a preset made before
 * BODY2 keeps its hash (and its rendered thumbnail).
 */
export function presetLook(preset: PresetLook): PresetLook {
  const body = { ...preset.body } as Partial<BodyParams>;
  for (const key of SHAPE_KEYS) if (!body[key]) delete body[key];
  // SWIM2: the underlayer only when chosen, so presets without one keep their hash.
  return {
    sex: preset.sex, body: body as BodyParams, head: preset.head, hair: preset.hair, outfit: preset.outfit,
    ...(preset.underlayer ? { underlayer: preset.underlayer } : {}),
  };
}

/** JSON with sorted object keys, so equal looks hash equally whatever the key order. */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** 64-bit FNV-1a (two 32-bit lanes) as 16 hex chars: cache keys, not security. */
export function hashString(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c ^ (a >>> 7), 0x01000193) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

/** Hash of a preset's look: a thumbnail rendered for this hash still shows the preset. */
export function presetLookHash(preset: PresetLook): string {
  return hashString(stableStringify(presetLook(preset)));
}

// --- Preset files (export / import of user presets, SPEC §14 "App-level library").

export interface PresetFile {
  format: typeof PRESET_FILE_FORMAT;
  version: typeof PRESET_FILE_VERSION;
  presets: CharacterPreset[];
}

export function presetFile(presets: readonly CharacterPreset[]): PresetFile {
  return { format: PRESET_FILE_FORMAT, version: PRESET_FILE_VERSION, presets: presets.map((p) => structuredClone(p)) };
}

/**
 * Reads an exported preset file (or a single preset object). Every preset is validated; the caller gives imported
 * presets fresh user ids, so importing twice never overwrites.
 */
export function parsePresetFile(value: unknown): CharacterPreset[] {
  if (value && typeof value === 'object' && 'format' in value) {
    const file = value as { format: unknown; version?: unknown; presets?: unknown };
    if (file.format !== PRESET_FILE_FORMAT) throw new Error('This is not a Scene Studio preset file');
    if (typeof file.version !== 'number' || file.version > PRESET_FILE_VERSION) {
      throw new Error('This preset file was made by a newer version of Scene Studio');
    }
    if (!Array.isArray(file.presets) || file.presets.length === 0) throw new Error('The preset file is empty');
    return file.presets.map(parsePreset);
  }
  return [parsePreset(value)];
}

/** A unique name among `taken` ("Maya", "Maya 2", …). */
export function uniqueName(name: string, taken: Iterable<string>): string {
  const names = new Set(taken);
  if (!names.has(name)) return name;
  for (let n = 2; ; n++) if (!names.has(`${name} ${n}`)) return `${name} ${n}`;
}
