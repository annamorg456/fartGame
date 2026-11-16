// Document and entity constructors.
import { emptyTimeline } from '../animation/timeline/model.ts';
import { defaultCameraParams } from '../cameras/model.ts';
import { defaultLightParams, type LightType } from '../rooms/lighting/lightEntity.ts';
import type { EmitterAttach, PaletteId } from '../particles/params.ts';
import { presetValues } from '../particles/presets.ts';
import { defaultBlanketParams } from '../blanket/model.ts';
import { DEFAULT_SHAPE } from '../character/body/sliders.ts';
import type { BlanketEntity, BodyParams, CameraEntity, EmitterEntity, LightEntity, CharacterEntity, HairParams, HeadParams, Id, PoseParams, PropEntity, SceneDoc, Transform, Vec3 } from './types.ts';

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

/** 12-char random id (crypto-strong where available). */
export function createId(): Id {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

export function identityTransform(position: Vec3 = [0, 0, 0]): Transform {
  return { position, rotationDeg: [0, 0, 0], scale: [1, 1, 1] };
}

export function createEmptyDocument(name = 'Untitled scene', now = new Date().toISOString()): SceneDoc {
  return {
    schemaVersion: 4,
    meta: { name, createdAt: now, updatedAt: now },
    room: null,
    lighting: { presetId: null, intensity: 1, temperatureShiftK: 0, lamps: {}, presetLights: true },
    entities: {},
    order: [],
    activeCameraId: null,
    timeline: emptyTimeline(),
    render: { width: 1920, height: 1080, transparentBackground: false },
  };
}

export function createProp(id: Id, assetId: string, name: string, position: Vec3 = [0, 0, 0]): PropEntity {
  return {
    kind: 'prop', id, name, assetId, transform: identityTransform(position),
    parentId: null, visible: true, locked: false, roomOwned: false, materials: {},
  };
}

/** Neutral body: every slider centered, height scale 1, age 0.25 (25 years; SPEC §5.2). */
export const DEFAULT_BODY_PARAMS: Readonly<BodyParams> = {
  height: 1, weight: 0, muscle: 0, shoulders: 0, waist: 0, hips: 0, chest: 0, legLength: 0, armThickness: 0,
  legThickness: 0, age: 0.25, ...DEFAULT_SHAPE,
};

/** Neutral head (SPEC §5.5): first face preset, a light-beige tone, brown eyes (BROWN_EYES, follow-up #62); mirrors src/character/head/params.ts. */
export const DEFAULT_HEAD_PARAMS: Readonly<HeadParams> = {
  face: { a: 1, b: null, mix: 0 }, skin: '#d9ad8b', eyes: '#6b4428', brows: { style: 1, color: null }, stubble: 0,
  beardId: null, expression: { id: null, amount: 1 }, mouthOpen: 0,
};

/** Default hair of a new character per sex (SPEC §5.6); mirrors src/character/head/params.ts. */
export const DEFAULT_HAIR_PARAMS: Record<'female' | 'male', Readonly<HairParams>> = {
  female: { styleId: 'hair.ponytail', color: '#523726', rootDarkening: 0.3 },
  male: { styleId: 'hair.short', color: '#30211a', rootDarkening: 0.3 },
};

/** Outfit of a new character (B7): t-shirt, jeans and sneakers for both sexes, until presets arrive (B11). */
export const DEFAULT_OUTFIT_IDS: readonly string[] = ['garment.tshirt', 'garment.jeans', 'garment.sneakers'];

/** Hair of characters saved before B6 (they were bald). */
export const BALD_HAIR: Readonly<HairParams> = { styleId: null, color: '#30211a', rootDarkening: 0.3 };

/** Default pose (SPEC §7.4): idle breathing at normal speed, no look-at, no tweaks, the clip's own hand prop. */
export const DEFAULT_POSE_PARAMS: Readonly<PoseParams> = {
  clipId: 'clip.idle_breathing', speed: 1, offset: 0, lookAt: { mode: 'none', point: null, targetId: null },
  torsoTwist: 0, headTilt: 0, handProp: 'auto', layers: { upper: null, head: null, additive: null },
};

export function defaultPose(offset = 0): PoseParams {
  return { ...structuredClone(DEFAULT_POSE_PARAMS) as PoseParams, offset };
}

/** Stable 0–4 s start offset from an entity id (files saved before B9 keep their characters out of sync). */
export function offsetFromId(id: Id): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return (h % 1000) / 250;
}

/** A camera (C1) with the default lens (35 mm, 16:9) at a position and rotation (degrees). */
export function createCamera(id: Id, name: string, position: Vec3 = [0, 1.6, 4], rotationDeg: Vec3 = [-8, 0, 0]): CameraEntity {
  return {
    kind: 'camera', id, name, transform: { position, rotationDeg, scale: [1, 1, 1] },
    parentId: null, visible: true, locked: false, ...defaultCameraParams(),
  };
}

export function createCharacter(id: Id, sex: 'female' | 'male', name: string, position: Vec3 = [0, 0, 0], poseOffset = 0): CharacterEntity {
  return {
    kind: 'character', id, name, transform: identityTransform([position[0], 0, position[2]]),
    parentId: null, visible: true, locked: false, source: { type: 'builtin', sex }, body: { ...DEFAULT_BODY_PARAMS },
    head: structuredClone(DEFAULT_HEAD_PARAMS) as HeadParams, hair: { ...DEFAULT_HAIR_PARAMS[sex] },
    outfit: { items: DEFAULT_OUTFIT_IDS.map((assetId) => ({ assetId })) }, pose: defaultPose(poseOffset),
    attachment: null,
  };
}

/**
 * B17 (SPEC §12): a character made from an imported rigged humanoid (`importId`). The pose, placement and timeline work
 * as for built-in characters; body, head, hair and outfit keep neutral values the runtime ignores (no garments).
 */
export function createImportedCharacter(id: Id, importId: Id, name: string, position: Vec3 = [0, 0, 0], poseOffset = 0): CharacterEntity {
  return {
    ...createCharacter(id, 'female', name, position, poseOffset),
    source: { type: 'imported', sex: 'female', importId },
    hair: { ...BALD_HAIR },
    outfit: { items: [] },
  };
}

/** A light (LGT1) with the type's defaults, at a position and rotation (degrees; it shines along local −Z). */
export function createLight(id: Id, type: LightType, name: string, position: Vec3 = [0, 2.2, 0], rotationDeg: Vec3 = [-90, 0, 0]): LightEntity {
  return {
    kind: 'light', id, name, transform: { position, rotationDeg, scale: [1, 1, 1] },
    parentId: null, visible: true, locked: false, ...defaultLightParams(type),
  };
}

/** An emitter (P1) from a preset: in the world at a position, or on a character's bone (offset in its space). */
export function createEmitter(id: Id, presetId: string, name: string, options: {
  position?: Vec3; attach?: EmitterAttach; palette?: PaletteId; seed?: number; start?: number;
} = {}): EmitterEntity {
  const { params, mode } = presetValues(presetId, options.palette);
  return {
    kind: 'emitter', id, name, transform: identityTransform(options.position ?? [0, 1, 0]),
    parentId: null, visible: true, locked: false, presetId, params, mode,
    attach: options.attach ?? { type: 'world' }, seed: options.seed ?? 1, start: options.start ?? 0,
  };
}

/** A blanket (BL1, SPEC §28.2) on a bed prop, with the default cover, fold and linen. */
export function createBlanket(id: Id, bedId: Id, name = 'Blanket', seed = 1): BlanketEntity {
  return {
    kind: 'blanket', id, name, transform: identityTransform(), parentId: bedId, visible: true, locked: false,
    ...defaultBlanketParams(), seed,
  };
}
