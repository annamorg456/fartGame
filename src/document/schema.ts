// zod schema for project files: every loaded document is validated before it reaches the store.
import { PRESET_IDS } from '../character/head/presets.ts';
import { z } from 'zod';
import { animeSettingsSchema } from '../style/anime/settings.ts';
import { styleOverridesSchema } from '../style/outline.ts';
import { AGE_MAX } from '../character/body/params.ts';
import { POSTURE_STYLES } from '../animation/polish/posture.ts';
import { PERSONALITIES } from '../animation/reactions/ladder.ts';
import { customPresetSchema } from './shapeSchema.ts';
import { BALD_HAIR, DEFAULT_HEAD_PARAMS, defaultPose, offsetFromId } from './factory.ts';
import { type HeadParams, type SceneDoc, type UnderlayerParams, UNDER_REGIONS, type UnderRegion } from './types.ts';
import { ATTACHMENT_POSES, targetId as attachTargetId, wouldCycle } from '../interaction/attachment/model.ts';
import { FIT_ARMS, FIT_MODES } from '../interaction/fit/layer.ts';
import { HAND_POSES } from '../animation/hands/fingers.ts';
import { HAND_REST_PARTS } from '../animation/hands/targets.ts';
import { FABRICS, PATTERN_SCALE_MAX, PATTERN_SCALE_MIN, PATTERNS } from '../character/materials/garmentLook.ts';
import { HARDWARE_FINISHES, IMAGE_SCALE_MAX, IMAGE_SCALE_MIN, PRINT_OFFSET_MAX } from '../character/materials/swimLook.ts';
import { UNDER_BOTTOM_IDS, UNDER_TOP_IDS } from '../character/outfit/underlayerStyles.ts';
import { emptyLayerActions } from '../animation/layers/types.ts';
import { SHAPE_KEYS, type ShapeKey } from '../character/body/sliders.ts';
import { FOCAL_RANGE, FOCUS_RANGE, F_STOP_RANGE } from '../cameras/model.ts';
import { MAX_SMOOTHING_S } from '../cameras/follow.ts';
import { PATH_DURATION_RANGE } from '../cameras/path.ts';
import { dropMissingCameraTargets } from './commands/camera.ts';
import { dropStaleTracks, timelineSchema } from './timelineSchema.ts';
import { dropMissingLightLinks, lightEntitySchema } from './lightSchema.ts';
import { dropMissingEmitterLinks, emitterEntitySchema } from './emitterSchema.ts';
import { dropMissingPrankLinks, prankSettingsSchema } from './prankSchema.ts';
import { blanketEntitySchema, blanketHasBed } from './blanketSchema.ts';
import { importedFileSchema, mySoundSchema, soundChoiceSchema, soundGroupSchema } from './soundSchema.ts';

// QR2: the hand pose choices as a zod enum tuple.
const HAND_POSE_CHOICES_TUPLE = ['auto', ...HAND_POSES] as const;

const finite = z.number().finite();
const vec3 = z.tuple([finite, finite, finite]);

const transform = z.object({ position: vec3, rotationDeg: vec3, scale: vec3 });

const materialOverride = z.object({
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  roughness: z.number().min(0).max(1).optional(),
  metalness: z.number().min(0).max(1).optional(),
  textureId: z.string().optional(),
});

const propEntity = z.object({
  kind: z.literal('prop'),
  id: z.string().min(1),
  name: z.string(),
  transform,
  parentId: z.string().nullable(),
  visible: z.boolean(),
  locked: z.boolean(),
  assetId: z.string().min(1),
  roomOwned: z.boolean(),
  materials: z.record(z.string(), materialOverride),
  prank: prankSettingsSchema.optional(),
  // B16 (SPEC §12): an imported image on a TV screen or inside a picture frame.
  image: z.object({ importId: z.string().min(1), fit: z.enum(['cover', 'contain']).catch('cover') }).optional(),
  // HOUSE1 (SPEC §47.2): the room of a house the prop is in.
  cellId: z.string().min(1).optional(),
  // QR8 (SPEC §43.8): soft furniture on/off and amount.
  soft: z.object({ enabled: z.boolean().catch(true), amount: z.number().min(0).max(2).catch(1) }).optional(),
  // ANIME4 (SPEC §46.5): per-object Anime style overrides (optional, no schema bump).
  styleOverrides: styleOverridesSchema.optional(),
});

const range = (min: number, max: number) => z.number().min(min).max(max);
const bodyParams = z.object({
  height: range(0.88, 1.12),
  weight: range(-1, 1),
  muscle: range(-1, 1),
  shoulders: range(-1, 1),
  waist: range(-1, 1),
  hips: range(-1, 1),
  chest: range(-1, 1),
  legLength: range(-1, 1),
  armThickness: range(-1, 1),
  legThickness: range(-1, 1),
  // Follow-up #31: characters are 20 to 26; older files load clamped to the oldest allowed look.
  age: range(0, 1).transform((v) => Math.min(v, AGE_MAX)),
  // BODY2 (SPEC §40.1): shaping sliders; files saved before BODY2 load them as 0 (the BODY1 shape, no schema bump).
  ...Object.fromEntries(SHAPE_KEYS.map((k) => [k, range(-1, 1).default(0)])) as Record<ShapeKey, z.ZodDefault<z.ZodNumber>>,
});

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const headParams = z.object({
  face: z.object({ a: z.number().int().min(1).max(6), b: z.number().int().min(1).max(6).nullable(), mix: range(0, 1) }),
  skin: hex,
  eyes: hex,
  brows: z.object({ style: z.number().int().min(1).max(4), color: hex.nullable() }),
  stubble: range(0, 1),
  beardId: z.string().nullable(),
  expression: z.object({
    // QR5: the unit-made presets joined the five B6 expressions (older files stay valid).
    id: z.enum(PRESET_IDS).nullable(),
    amount: range(0, 1),
  }),
  mouthOpen: range(0, 1),
});
const hairParams = z.object({ styleId: z.string().nullable(), color: hex, rootDarkening: range(0, 1) });

// B7: garments only (manifest ids 'garment.*'); the underlayer can never be an item (SPEC §6.6).
// B8: an optional look per item (SPEC §6.5); files without it load with the garment defaults.
// SWIM1 (SPEC §40.3): pattern rotation, zone colors, hardware finish, an imported image; the matching-set toggle.
const lookImage = z.object({
  importId: z.string().min(1).max(100),
  mode: z.enum(['tile', 'print']),
  scale: range(IMAGE_SCALE_MIN, IMAGE_SCALE_MAX),
  rotation: range(-360, 360),
  offset: z.tuple([range(-PRINT_OFFSET_MAX, PRINT_OFFSET_MAX), range(-PRINT_OFFSET_MAX, PRINT_OFFSET_MAX)]),
});
const garmentLook = z.object({
  color: hex.optional(),
  secondary: hex.optional(),
  pattern: z.enum(PATTERNS).optional(),
  patternScale: z.number().min(PATTERN_SCALE_MIN).max(PATTERN_SCALE_MAX).optional(),
  patternRotation: range(-360, 360).optional(),
  fabric: z.enum(FABRICS).optional(),
  trim: hex.optional(),
  ties: hex.optional(),
  hardware: hex.optional(),
  hardwareFinish: z.enum(HARDWARE_FINISHES).optional(),
  image: lookImage.optional(),
});
const outfitState = z.object({
  items: z.array(z.object({ assetId: z.string().regex(/^garment\./), look: garmentLook.optional() })).max(32),
  matchingSet: z.boolean().optional(),
  // Follow-up #34: underlayer pieces taken off (in UNDER_REGIONS order, no repeats; dropped when empty).
  bare: z.array(z.enum(['under_upper', 'under_lower'])).max(4).optional(),
}).transform(({ bare, ...rest }): typeof rest & { bare?: UnderRegion[] } => {
  const clean = UNDER_REGIONS.filter((r) => bare?.includes(r));
  return clean.length ? { ...rest, bare: clean } : rest;
});

// SWIM2 (SPEC §40.4): underlayer styles and look (optional, no schema bump). Unknown styles (a newer or edited file)
// are dropped on load, so the piece falls back to the default instead of failing the file; empty choices are dropped.
const underlayerParams = z.object({
  top: z.enum(UNDER_TOP_IDS).optional().catch(undefined),
  bottom: z.enum(UNDER_BOTTOM_IDS).optional().catch(undefined),
  look: garmentLook.optional(),
  bottomLook: garmentLook.optional(),
}).transform((u): UnderlayerParams | undefined => {
  const out: UnderlayerParams = {};
  if (u.top) out.top = u.top;
  if (u.bottom) out.bottom = u.bottom;
  if (u.look) out.look = u.look;
  if (u.bottomLook) out.bottomLook = u.bottomLook;
  return Object.keys(out).length ? out : undefined;
});

// L1 (SPEC §30): one action per layer (upper, head, additive) over the base clip; files without layers have none.
const layerAction = z.object({
  clipId: z.string().regex(/^clip\./),
  weight: range(0, 1),
  speed: range(0.25, 2),
  offset: z.number().finite().min(-3600).max(3600),
  loop: z.boolean(),
}).nullable();
const layerActions = z.object({ upper: layerAction, head: layerAction, additive: layerAction });

// B9 (SPEC §7.4): the default clip, speed, start offset, look-at, tweaks and hand prop.
const poseParams = z.object({
  clipId: z.string().regex(/^clip\./),
  speed: range(0.25, 2),
  offset: z.number().finite().min(-3600).max(3600),
  lookAt: z.object({
    mode: z.enum(['none', 'point', 'character', 'camera']),
    point: vec3.nullable(),
    targetId: z.string().nullable(),
  }),
  torsoTwist: range(-30, 30),
  headTilt: range(-20, 20),
  handProp: z.enum(['auto', 'none', 'phone', 'book', 'lipstick', 'brush', 'pendulum', 'sock', 'tshirt', 'boxers']), // §49.3: + lipstick, brush; #61: + pendulum, laundry
  layers: layerActions.default(() => emptyLayerActions()),
});

// ATT1 (SPEC §33.1): target, anchor (or 'auto' + frame), pose family, unbounded placement, followTarget.
const attachmentSchema = z.object({
  target: z.discriminatedUnion('type', [
    z.object({ type: z.literal('object'), id: z.string().min(1) }),
    z.object({ type: z.literal('character'), id: z.string().min(1) }),
    z.object({ type: z.literal('floor') }),
  ]),
  anchor: z.string().min(1),
  autoFrame: z.object({ position: vec3, normal: vec3, forward: vec3, bone: z.string().min(1).optional() }).optional(),
  pose: z.enum(ATTACHMENT_POSES),
  clipId: z.string().regex(/^clip\./).optional(),
  offset: vec3,
  rotationDeg: z.object({ yaw: finite, pitch: finite, roll: finite }),
  followTarget: z.boolean(),
  frozenFrame: z.object({ position: vec3, quaternion: z.tuple([finite, finite, finite, finite]), scale: vec3 }).optional(),
});

const characterObject = z.object({
  kind: z.literal('character'),
  id: z.string().min(1),
  name: z.string(),
  transform,
  parentId: z.string().nullable(),
  visible: z.boolean(),
  locked: z.boolean(),
  // B17: imported rigged humanoids (optional variant, no schema bump).
  source: z.discriminatedUnion('type', [
    z.object({ type: z.literal('builtin'), sex: z.enum(['female', 'male']) }),
    z.object({ type: z.literal('imported'), sex: z.enum(['female', 'male']), importId: z.string().min(1) }),
  ]),
  body: bodyParams,
  // B5 files have no head or hair: they load with the neutral head and stay bald, as they were.
  head: headParams.default(() => structuredClone(DEFAULT_HEAD_PARAMS) as HeadParams),
  hair: hairParams.default(() => ({ ...BALD_HAIR })),
  // Files saved before B7 load in the underlayer only, as they were.
  outfit: outfitState.default(() => ({ items: [] })),
  underlayer: underlayerParams.optional(),
  // SWIM3 (§40.5): the stashed clothes of a quick switch (optional, no schema bump).
  outfitStash: outfitState.optional(),
  pose: poseParams.optional(),
  attachment: attachmentSchema.nullable().default(null),
  fartSound: soundChoiceSchema.optional(),
  skin: z.object({ finish: z.number().min(0).max(1), softness: z.number().min(0).max(1) }).optional(),
  detail: z.enum(['auto', 'low', 'high']).optional(),
  softTissue: z.number().min(0).max(1).optional(),
  breathing: z.number().min(0).max(1).optional(),
  hairMotion: z.number().min(0).max(2).optional(),
  clothMotion: z.number().min(0).max(2).optional(),
  physicality: z.number().min(0).max(1).optional(),
  // ANIME4 (SPEC §46.5): per-object Anime style overrides (optional, no schema bump).
  styleOverrides: styleOverridesSchema.optional(),
  stackSway: z.object({
    amount: z.number().min(0).max(3), freq: z.number().min(0.1).max(3), damping: z.number().min(0.05).max(1), seed: z.number().int().min(0),
  }).optional(),
  stackStruggle: z.boolean().optional(),
  // BLQ2 (§44.2): Grab blanket per hand and the burrito wrap (optional, no schema bump).
  blanketGrab: z.object({ l: z.number().min(0).max(1), r: z.number().min(0).max(1), wrap: z.number().min(0).max(1) }).optional(),
  // QR1 (§43.1): the Fit layer settings (optional, no schema bump).
  fit: z.object({
    enabled: z.boolean(), amount: z.number().min(0).max(1), mode: z.enum(FIT_MODES), slouch: z.number().min(0).max(1), arms: z.enum(FIT_ARMS),
  }).optional(),
  // QR2 (§43.2): feet and hands settings, keyed hand rests (optional, no schema bump).
  limbs: z.object({
    feet: z.boolean(), speedMatch: z.boolean(), hands: z.boolean(), fingers: z.boolean(),
    handPose: z.object({ l: z.enum(HAND_POSE_CHOICES_TUPLE), r: z.enum(HAND_POSE_CHOICES_TUPLE) }),
    rests: z.array(z.object({
      t: z.number().min(0), hand: z.enum(['l', 'r']),
      // §49.3: `part` puts the hand on that part of the other body (absent = the shoulder).
      target: z.object({ id: z.string().min(1), side: z.enum(['l', 'r']), part: z.enum(HAND_REST_PARTS).optional() }).nullable(),
    })),
  }).optional(),
  // QR3 (§43.3): motion polish settings (optional, no schema bump).
  polish: z.object({
    inertial: z.boolean(), transitions: z.boolean(), anticipation: z.number().min(0).max(2), overlap: z.number().min(0).max(2),
    posture: z.enum(POSTURE_STYLES), postureAmount: z.number().min(0).max(1), turnFirst: z.boolean(),
  }).optional(),
  // QR4 (§43.4): life and gaze settings (optional, no schema bump).
  life: z.object({
    idle: z.boolean(), liveliness: z.number().min(0).max(1), fidgets: z.boolean(), gaze: z.boolean(), speakers: z.boolean(), blinks: z.boolean(),
  }).optional(),
  // QR7 (§43.7): smell reactions per character (optional, no schema bump).
  smell: z.object({
    enabled: z.boolean().optional(), personality: z.enum(['auto', ...PERSONALITIES]).optional(), sensitivity: z.number().min(0).max(2).optional(),
  }).optional(),
  // QR5 (§43.5): face detail settings (optional, no schema bump).
  faceDetail: z.object({
    intensity: z.number().min(0).max(1.5), asymmetry: z.number().min(0).max(1), accompany: z.boolean(), micro: z.boolean(), lipSync: z.boolean(),
  }).optional(),
  // Follow-up #45 (§49.5): makeup per region, colour + amount (optional, no schema bump).
  makeup: z.object({
    lips: z.object({ color: hex, amount: range(0, 1) }).optional(),
    cheeks: z.object({ color: hex, amount: range(0, 1) }).optional(),
    eyes: z.object({ color: hex, amount: range(0, 1) }).optional(),
  }).optional(),
});

// Files saved before B9 have no pose: idle breathing with a stable per-id offset, so their characters stay out of
// sync as they were (the B5 idle used the same offset).
// SWIM2: an underlayer choice that is empty after cleaning is left out (absent = the defaults).
const characterEntity = characterObject.transform(({ underlayer, ...c }) => ({
  ...c, ...(underlayer ? { underlayer } : {}), pose: c.pose ?? defaultPose(offsetFromId(c.id)),
}));

// C1 (SPEC §25.1): lens, aspect, clipping, roll, DOF, effects, constraints and shake. A new kind, so older files
// (without cameras) load unchanged.
const unit = range(0, 1);
const cameraEntity = z.object({
  kind: z.literal('camera'),
  id: z.string().min(1),
  name: z.string(),
  transform,
  parentId: z.string().nullable(),
  visible: z.boolean(),
  locked: z.boolean(),
  focalLengthMm: range(FOCAL_RANGE[0], FOCAL_RANGE[1]),
  sensor: z.object({ widthMm: z.literal(36), heightMm: z.literal(24) }),
  aspect: z.enum(['16:9', '9:16', '1:1', '4:5', 'custom']),
  near: range(0.001, 10),
  far: range(1, 10000),
  rollDeg: range(-180, 180),
  dof: z.object({
    enabled: z.boolean(),
    focus: z.discriminatedUnion('type', [
      z.object({ type: z.literal('distance'), distance: range(FOCUS_RANGE[0], FOCUS_RANGE[1]) }),
      z.object({ type: z.literal('target'), targetId: z.string().min(1), bone: z.string().min(1).optional() }),
    ]),
    fStop: range(F_STOP_RANGE[0], F_STOP_RANGE[1]),
  }),
  effects: z.object({ vignette: unit, grain: unit, motionBlur: unit }),
  exposureEV: range(-10, 10),
  whiteBalanceK: range(1000, 20000),
  // LGT2 (§34.4): bloom and grading. Optional: older cameras use the defaults.
  look: z.object({ bloom: unit, contrast: range(-1, 1), saturation: range(-1, 1), warmth: range(-1, 1) }).optional(),
  lookAt: z.object({ targetId: z.string().min(1), bone: z.string().min(1).optional(), frame: z.tuple([range(-1, 1), range(-1, 1)]).optional(), up: vec3.optional() }).optional(),
  follow: z.object({
    targetId: z.string().min(1),
    bone: z.string().min(1).optional(),
    offset: vec3,
    space: z.enum(['world', 'target']),
    smoothing: range(0, MAX_SMOOTHING_S),
  }).optional(),
  shake: z.object({
    enabled: z.boolean(),
    type: z.enum(['handheld-subtle', 'handheld-strong', 'impact']),
    amplitude: range(0, 20),
    frequency: range(0, 60),
    seed: z.number().int(),
    triggerAt: finite.optional(),
  }),
  // C2 (§25.4–§25.6): spline path, dolly zoom constraint, impact bursts. Optional, so C1 files load unchanged.
  path: z.object({
    enabled: z.boolean(),
    points: z.array(z.object({ id: z.string().min(1), position: vec3, handle: vec3.optional() })),
    start: finite,
    duration: range(PATH_DURATION_RANGE[0], PATH_DURATION_RANGE[1]),
    easing: z.enum(['linear', 'easeIn', 'easeOut', 'easeInOut', 'smooth']),
    ease: range(0, 1).optional(),
    aim: z.enum(['tangent', 'camera']),
    lookAt: z.object({ targetId: z.string().min(1), bone: z.string().min(1).optional() }).optional(),
  }).optional(),
  dollyZoom: z.object({
    targetId: z.string().min(1),
    bone: z.string().min(1).optional(),
    start: finite,
    end: finite,
    refFocalMm: range(FOCAL_RANGE[0], FOCAL_RANGE[1]),
    refDepth: z.number().positive(),
  }).optional(),
  impacts: z.array(z.object({
    id: z.string().min(1),
    t: finite,
    eventId: z.string().min(1).optional(),
    amplitude: range(0, 20),
    frequency: range(0, 60),
    seed: z.number().int(),
  })).optional(),
  // QR11: the fart marker "Direct this" made the camera for.
  directedFor: z.string().min(1).optional(),
});

const entity = z.discriminatedUnion('kind', [
  propEntity, characterEntity, cameraEntity, lightEntitySchema(transform), emitterEntitySchema(transform), blanketEntitySchema(transform),
]);

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);

const wallFinish = z.object({ paint: hexColor, wallpaperId: z.string().nullable(), wallpaperColor: hexColor });

const roomSurfaces = z.object({
  floor: z.object({ materialId: z.string().min(1), color: hexColor.optional() }),
  walls: wallFinish.extend({
    // SCN1: per-wall overrides (accent wall).
    overrides: z.object({ north: wallFinish, south: wallFinish, east: wallFinish, west: wallFinish }).partial().optional(),
  }),
});

const roomInstance = z.object({
  assetId: z.string().min(1),
  surfaces: roomSurfaces,
  hideCeiling: z.boolean(),
  // HOUSE1 (SPEC §47.2): per-room surfaces of a house (optional, no schema bump).
  cellSurfaces: z.record(z.string().min(1), roomSurfaces.partial()).optional(),
});

// P3: imported files (SPEC §14), in soundSchema.ts.
const importedFile = importedFileSchema;

export const sceneDocSchema = z
  .object({
    schemaVersion: z.literal(4),
    meta: z.object({
      name: z.string(),
      createdAt: z.string(),
      updatedAt: z.string(),
      fromTemplate: z.string().optional(),
    }),
    room: roomInstance.nullable(),
    lighting: z.object({
      presetId: z.string().nullable(),
      intensity: z.number().min(0.2).max(2),
      temperatureShiftK: z.number().min(-2000).max(2000),
      lamps: z.record(z.string(), z.boolean()),
      presetLights: z.boolean().default(true),
      environmentOverride: z.object({ rigId: z.string().min(1), intensity: z.number().min(0).max(5) }).nullable().optional(),
    }),
    entities: z.record(z.string(), entity),
    order: z.array(z.string()),
    activeCameraId: z.string().nullable(),
    timeline: timelineSchema(attachmentSchema),
    render: z.object({
      width: z.number().int().positive(),
      height: z.number().int().positive(),
      transparentBackground: z.boolean(),
      // ANIME2 (SPEC §46.2): the project style and the anime settings (optional, no schema bump; absent = Standard).
      style: z.enum(['standard', 'anime']).optional(),
      anime: animeSettingsSchema.optional(),
    }),
    imports: z.record(z.string(), importedFile).optional(),
    // SND1 (§24.2): copies of the my sounds and groups the project uses.
    sounds: z.record(z.string(), mySoundSchema).optional(),
    soundGroups: z.record(z.string(), soundGroupSchema).optional(),
    // P6 (§22.6): the project's custom fart presets.
    customPresets: z.record(z.string(), customPresetSchema).optional(),
    // QR10 (§43.10): foley and room sound settings.
    foley: z.object({
      enabled: z.boolean().optional(),
      volumes: z.object({
        footsteps: z.number().min(0).max(2).optional(),
        cloth: z.number().min(0).max(2).optional(),
        furniture: z.number().min(0).max(2).optional(),
        blanket: z.number().min(0).max(2).optional(),
        impacts: z.number().min(0).max(2).optional(),
        // Follow-up #38: automatic voices and the room ambience.
        voices: z.number().min(0).max(2).optional(),
        ambience: z.number().min(0).max(2).optional(),
      }).optional(),
      acoustics: z.boolean().optional(),
      reverb: z.number().min(0).max(2).optional(),
      followCamera: z.boolean().optional(),
    }).optional(),
  })
  .superRefine((doc, ctx) => {
    for (const [key, value] of Object.entries(doc.entities)) {
      if (key !== value.id) ctx.addIssue({ code: 'custom', message: `Entity key "${key}" does not match its id "${value.id}"` });
      if (value.parentId && !doc.entities[value.parentId]) {
        ctx.addIssue({ code: 'custom', message: `Entity "${value.name}" has a missing parent` });
      }
    }
    const ids = new Set(Object.keys(doc.entities));
    if (doc.order.length !== ids.size || doc.order.some((id) => !ids.has(id))) {
      ctx.addIssue({ code: 'custom', message: 'Outliner order does not match the entities' });
    }
  })
  // An attachment whose target is gone (or that would loop) is dropped: the character stands free, as it would after
  // its target was deleted.
  .transform((doc) => {
    for (const entity of Object.values(doc.entities)) {
      if (entity.kind !== 'character' || !entity.attachment) continue;
      const target = attachTargetId(entity.attachment.target);
      const missing = target !== null && (!doc.entities[target] || target === entity.id);
      if (missing || wouldCycle(doc, entity.id, entity.attachment.target)) entity.attachment = null;
    }
    // C1: camera constraints and focus targets whose entity is gone are dropped; so is a stale active camera.
    for (const entity of Object.values(doc.entities)) if (entity.kind === 'camera') dropMissingCameraTargets(entity, doc.entities);
    if (doc.activeCameraId && doc.entities[doc.activeCameraId]?.kind !== 'camera') doc.activeCameraId = null;
    // LGT1: aim targets and practical links to missing items are dropped (a practical without its lamp is a point light).
    for (const entity of Object.values(doc.entities)) if (entity.kind === 'light') dropMissingLightLinks(entity, doc.entities);
    // P1: emitters on a missing character or prop stay in the world.
    for (const entity of Object.values(doc.entities)) if (entity.kind === 'emitter') dropMissingEmitterLinks(entity, doc.entities);
    // P4: cushions on missing furniture lie free; held pranks of missing characters are dropped.
    for (const entity of Object.values(doc.entities)) if (entity.kind === 'prop') dropMissingPrankLinks(entity, doc.entities);
    // BL1: a blanket without its bed is dropped (it only exists on a bed).
    for (const entity of Object.values(doc.entities)) {
      if (entity.kind === 'blanket' && !blanketHasBed(entity, doc.entities)) {
        delete doc.entities[entity.id];
        doc.order = doc.order.filter((id) => id !== entity.id);
      }
    }
    // B14: tracks of missing entities are dropped.
    dropStaleTracks(doc.timeline, (id) => id in doc.entities);
    return doc;
  }) satisfies z.ZodType<SceneDoc>;

// B11: character presets (src/character/presets/preset.ts) validate their look with the same rules as documents.
export {
  bodyParams as bodyParamsSchema, headParams as headParamsSchema, hairParams as hairParamsSchema, outfitState as outfitStateSchema,
  underlayerParams as underlayerParamsSchema,
};
