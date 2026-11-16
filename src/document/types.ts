// The scene document (SPEC §4.3): plain, serializable JSON. It is the single source of truth; the runtime
// (three.js objects) is always rebuilt from it. Entity kinds grow batch by batch (character B5, camera C1,
// emitter P1, blanket BL1); each addition bumps the schema or adds an optional field with a migration.
import type { GarmentLook } from '../character/materials/garmentLook.ts';
import type { Attachment } from '../interaction/attachment/model.ts';
import type { LayerActions } from '../animation/layers/types.ts';
import type { CameraParams } from '../cameras/model.ts';
import type { TimelineDoc } from '../animation/timeline/model.ts';
import type { LightParams } from '../rooms/lighting/lightEntity.ts';
import type { EmitterFields } from '../particles/params.ts';
import type { CustomFartPreset } from '../particles/customPresets.ts';
import type { PrankSettings } from '../interaction/pranks/model.ts';
import type { BlanketParams } from '../blanket/model.ts';
import type { StyleId } from '../style/registry.ts';
import type { AnimeSettings } from '../style/anime/settings.ts';
import type { StyleOverrides } from '../style/outline.ts';
import type { MySound, SoundChoice, SoundGroup } from '../audio/groups.ts';
import type { FoleySettings } from '../audio/foley/settings.ts';
import type { ShapeKey } from '../character/body/sliders.ts';
import type { StackSway } from '../stacking/sway.ts';
import type { FitSettings } from '../interaction/fit/layer.ts';
import type { LimbSettings } from '../animation/limbs.ts';
import type { PolishSettings } from '../animation/polish/settings.ts';
import type { LifeSettings } from '../animation/life/settings.ts';
import type { FaceDetailSettings } from '../character/head/faceDetail.ts';
import type { SmellProfile } from '../animation/reactions/settings.ts';
import type { PresetId } from '../character/head/presets.ts';
import type { UnderBottomId, UnderTopId } from '../character/outfit/underlayerStyles.ts';
import type { CharacterMakeup } from '../character/materials/makeup.ts';

export type { Attachment, AttachmentPose, AttachmentTarget, AutoFrame, PlacementValues } from '../interaction/attachment/model.ts';
export type { ActionLayer, LayerAction, LayerActions } from '../animation/layers/types.ts';
export type { CameraAspect, CameraDof, CameraEffects, CameraFollow, CameraImpact, CameraLookAt, CameraLookParams, CameraParams, CameraShake, DofFocus, ShakeType } from '../cameras/model.ts';
export type { CameraPath, CameraPathPoint } from '../cameras/path.ts';
export type { DollyZoomConstraint } from '../cameras/dollyZoom.ts';
export type { LightColor, LightFlicker, LightParams, LightSpot, LightType, PresetSlot } from '../rooms/lighting/lightEntity.ts';
export type { EmissionMode, EmitterAttach, EmitterEffect, EmitterFields, EmitterParams, PaletteId } from '../particles/params.ts';
export type { CushionSeat, PrankHolder, PrankKind, PrankSettings, PrankSocket } from '../interaction/pranks/model.ts';
export type { BlanketLook, BlanketParams } from '../blanket/model.ts';
export type { OutlineMode, OutlineOverride, StyleOverrides } from '../style/outline.ts';

export type Id = string;
export type Vec3 = [number, number, number];

export interface Transform {
  position: Vec3;
  /** XYZ Euler angles in degrees (human-readable files; interpolation uses quaternions). */
  rotationDeg: Vec3;
  scale: Vec3;
}

export interface EntityBase {
  id: Id;
  name: string;
  /** Local to the parent when `parentId` is set (e.g. a character snapped to a couch). */
  transform: Transform;
  parentId: Id | null;
  visible: boolean;
  locked: boolean;
}

export interface MaterialOverride {
  color?: string;
  roughness?: number;
  metalness?: number;
  textureId?: string;
}

export interface PropEntity extends EntityBase {
  kind: 'prop';
  /** Manifest id, e.g. 'prop.side_table_01'. */
  assetId: string;
  /** Came with the room template; still deletable. */
  roomOwned: boolean;
  materials: Record<string, MaterialOverride>;
  /** P4 (SPEC §23): prank props (whoopee cushion, stink bomb, spray can, air freshener, clothespin). Absent = none. */
  prank?: PrankSettings;
  /** B16 (SPEC §12): an imported image shown on the prop's screen or artwork (TV, picture frames). Absent = the asset's own. */
  image?: PropImage;
  /** HOUSE1 (SPEC §47.2): the room of the house the prop is in (loading order, culling); derived from its position when absent. */
  cellId?: string;
  /**
   * QR8 (§43.8): soft furniture (cushions, mattress, pillows, bean bag give way under bodies): on/off and an amount
   * 0–2. Absent = on, 1; only pieces with soft regions (rooms/soft/regions.ts) use it.
   */
  soft?: { enabled: boolean; amount: number };
  /** ANIME4 (SPEC §46.5): per-object Anime style overrides (outline mode, thickness, colour); absent = auto. */
  styleOverrides?: StyleOverrides;
}

/** B16: an imported image (`SceneDoc.imports`, kind 'image') on a TV screen or inside a picture frame. */
export interface PropImage {
  importId: Id;
  /** 'cover' fills the screen or frame (cropping the image), 'contain' shows all of it (bars on the sides). */
  fit: 'cover' | 'contain';
}

/**
 * Body parameters of a built-in character (SPEC §5.2): see src/character/body/params.ts for ranges. BODY2 (§40.1) adds
 * the shaping sliders (`ShapeKey`, −1 … 1); files saved before it load them as 0 (the BODY1 shape).
 */
export interface BodyParams extends Record<ShapeKey, number> {
  height: number;
  weight: number;
  muscle: number;
  shoulders: number;
  waist: number;
  hips: number;
  chest: number;
  legLength: number;
  armThickness: number;
  legThickness: number;
  age: number;
}

/** QR5: every expression preset (the five B6 expressions and the unit-made ones, `character/head/presets.ts`). */
export type ExpressionId = PresetId;

/** Head parameters (SPEC §5.5): see src/character/head/params.ts for ranges and palettes. Colors are sRGB hex. */
export interface HeadParams {
  face: { a: number; b: number | null; mix: number };
  skin: string;
  eyes: string;
  brows: { style: number; color: string | null };
  stubble: number;
  beardId: string | null;
  expression: { id: ExpressionId | null; amount: number };
  mouthOpen: number;
}

/** Hair (SPEC §5.6): a manifest style id, the built-in buzz cut, or null (bald). */
export interface HairParams {
  styleId: string | null;
  color: string;
  rootDarkening: number;
}

/**
 * Outfit (SPEC §6.1, B7): worn garments by manifest id ('garment.tshirt'), cleaned by the rules in
 * src/character/outfit/rules.ts. The underlayer is never an item: it is worn unless taken off with `bare` (§6.6).
 */
export interface OutfitState {
  /** B8: `look` holds what the user changed (colors, pattern, scale, fabric); missing fields use the garment default. */
  items: Array<{ assetId: string; look?: GarmentLook }>;
  /** SWIM1 (SPEC §40.3): the look of the worn swim top and bottom stays in sync (absent = off). */
  matchingSet?: boolean;
  /**
   * Follow-up #34 (SPEC §6.6): underlayer pieces taken off ("Bare" in the Clothes tab): an uncovered bare region shows
   * the body, which has no anatomical detail. Absent = both pieces worn.
   */
  bare?: UnderRegion[];
}

/** The two underlayer pieces (§6.2 rule 5). */
export type UnderRegion = 'under_upper' | 'under_lower';
export const UNDER_REGIONS: readonly UnderRegion[] = ['under_upper', 'under_lower'];

export type { UnderBottomId, UnderTopId } from '../character/outfit/underlayerStyles.ts';

/**
 * SWIM2 (SPEC §40.4): the style and look of the always-worn underlayer (rule 5 unchanged). Absent fields = the
 * defaults (sports top + classic brief, boxer briefs); a style the installed body build lacks falls back to the
 * default piece. `look` styles both pieces (a swim look: colour, pattern, fabric); `bottomLook`, when set, styles the
 * bottom on its own (the matching set is off).
 */
export interface UnderlayerParams {
  top?: UnderTopId;
  bottom?: UnderBottomId;
  look?: GarmentLook;
  bottomLook?: GarmentLook;
}

export type LookAtMode = 'none' | 'point' | 'character' | 'camera';
/** §49.3: the lipstick and the makeup brush were added (keyable as `character.handProp`). */
export type HandPropChoice = 'auto' | 'none' | 'phone' | 'book' | 'lipstick' | 'brush' | 'pendulum' | 'sock' | 'tshirt' | 'boxers';

/**
 * Pose (SPEC §7.4, B9): the default clip (used where no timeline block covers the time), its speed (0.25–2×) and start
 * offset (seconds), look-at, torso twist (±30°), head tilt (±20°) and the hand prop ('auto' follows the clip).
 */
export interface PoseParams {
  /** Manifest id, e.g. 'clip.idle_breathing'. */
  clipId: string;
  speed: number;
  offset: number;
  lookAt: { mode: LookAtMode; point: Vec3 | null; targetId: Id | null };
  torsoTwist: number;
  headTilt: number;
  handProp: HandPropChoice;
  /** L1 (SPEC §30): one action per layer over the base clip (`clipId`), or null. Files without it load with none. */
  layers: LayerActions;
}

/**
 * Where a character's body comes from: a built-in body, or (B17, SPEC §12) an imported rigged humanoid model
 * (`importId` = its `SceneDoc.imports` record, kind 'model' with `humanoid`). `sex` picks the clip set our clips are
 * retargeted from (imported characters keep the default female set unless changed).
 */
export type CharacterSource =
  | { type: 'builtin'; sex: 'female' | 'male' }
  | { type: 'imported'; sex: 'female' | 'male'; importId: Id };

/**
 * A character (SPEC §4.3). Built-in bodies always wear the underlayer (§6.6). B6 adds head and hair, B7 the
 * outfit, B9 the pose (files without them load with defaults); ATT1 the attachment (schema 3, migrated from `anchor`).
 * B17: imported humanoids use the pose, placement, timeline and voice; body, head, hair and outfit stay unused.
 */
export interface CharacterEntity extends EntityBase {
  kind: 'character';
  source: CharacterSource;
  body: BodyParams;
  head: HeadParams;
  hair: HairParams;
  outfit: OutfitState;
  /** SWIM2 (§40.4): underlayer styles and look; absent = the defaults (old documents keep their underlayer). */
  underlayer?: UnderlayerParams;
  /**
   * SWIM3 (§40.5): the clothes outfit put aside by a quick switch to Swimwear or Underwear only (or Start in), restored
   * exactly by "Back to clothes"; absent = nothing stashed.
   */
  outfitStash?: OutfitState;
  pose: PoseParams;
  /**
   * ATT1 (SPEC §33.1): what the character rests on (object, character or floor), or null when it stands free. While
   * attached, the root is resolved from the attachment and `transform` keeps the last free-standing transform.
   */
  attachment: Attachment | null;
  /** SND1 (§24.2): this character's fart sound or group (absent = the Fart controls' default). */
  fartSound?: SoundChoice;
  /** SKIN1 (§39.1): Finish (matte 0 ↔ dewy 1) and Softness (how far light scatters), keyframeable; absent = defaults. */
  skin?: CharacterSkin;
  /** SMOOTH1 (§5.9): subdivision detail override; absent = Auto (by distance). Low = the cage only, High = full detail. */
  detail?: CharacterDetail;
  /** FLESH1 (§39.2): Soft-tissue motion amount (0 = none, 1 = strong), keyframeable; absent = subtle (0.35). */
  softTissue?: number;
  /** FLESH2 (§39.4): Breathing amount (0 = none, 1 = deep), keyframeable; absent = calm (0.5). */
  breathing?: number;
  /** HAIR1 (§42): Hair motion amount (0 = rigid, 1 = natural, 2 = floppy), keyframeable; absent = natural (1). */
  hairMotion?: number;
  /** QR9 (§43.9): Clothing motion amount (0 = as skinned, 1 = natural, 2 = floppy), keyframeable; absent = natural (1). */
  clothMotion?: number;
  /**
   * ANQ3 (§44.6): Physicality (0 = none: no physical responses and canned fallen poses, 1 = strong), keyframeable;
   * absent = 0.5 (the recipes as tuned).
   */
  physicality?: number;
  /** ANIME4 (SPEC §46.5): per-object Anime style overrides (outline mode, thickness, colour); absent = auto. */
  styleOverrides?: StyleOverrides;
  /** S3 (§29.5): the sway of the stack this character is the base of (amount keyframeable); absent = defaults. */
  stackSway?: StackSway;
  /** S3 (§29.7): the squished-bottom struggle with 3+ on top; absent = on. */
  stackStruggle?: boolean;
  /** QR1 (§43.1): the Fit layer (adaptive sitting and lying); absent = on, full amount, Auto. */
  fit?: FitSettings;
  /** QR2 (§43.2): feet and hands (locking, steps, ground, speed-matched walks, hand rests, fingers); absent = all on. */
  limbs?: LimbSettings;
  /**
   * QR3 (§43.3): motion polish (inertial blends, automatic transitions, anticipation, overlapping action, posture
   * style, turning before walking); absent = the defaults (all on, neutral posture).
   */
  polish?: PolishSettings;
  /**
   * QR4 (§43.4): life and gaze (idle life, Liveliness, fidgets, gaze, look at whoever talks, state blinks); absent =
   * the defaults (all on except the speaker look, Liveliness 0.5).
   */
  life?: LifeSettings;
  /**
   * QR5 (§43.5): face detail (expression intensity, asymmetry, automatic accompaniment, micro-expressions, mouth
   * shapes); absent = the defaults (1, 0.5, all on).
   */
  faceDetail?: FaceDetailSettings;
  /**
   * QR7 (§43.7): how this character reacts to smells (on, personality Auto or one of five, sensitivity 0–2); absent =
   * the defaults (on, Auto, 1).
   */
  smell?: Partial<SmellProfile>;
  /**
   * BLQ2 (§44.2): "Grab blanket" per hand and the burrito wrap (0/1, keyed as step params character.blanket.l / r /
   * wrap). Absent = none (and no timeline rows).
   */
  blanketGrab?: { l: number; r: number; wrap: number };
  /**
   * Follow-up #45 (§49.5): makeup per region (lips, cheeks, eyes): colour (static) and amount 0–1 (keyed as linear
   * params character.makeup.lips / cheeks / eyes). Absent = none (and no timeline rows); a missing region = amount 0.
   */
  makeup?: CharacterMakeup;
}

export type CharacterDetail = 'auto' | 'low' | 'high';

export interface CharacterSkin {
  finish: number;
  softness: number;
}

/**
 * A camera (SPEC §25.1, C1): lens, aspect, clipping, roll, depth of field, render-time effects, constraints (look-at,
 * follow) and shake. Several per scene; `SceneDoc.activeCameraId` is the one that renders. Scale is always 1.
 */
export interface CameraEntity extends EntityBase, CameraParams {
  kind: 'camera';
}

/**
 * A light (SPEC §34.2, LGT1): sun, area, spot, point or practical (a lamp's light, parented to the lamp prop). Lights
 * shine along local −Z; scale is always 1. Preset lights are `presetOwned` and keep their `presetSlot`.
 */
export interface LightEntity extends EntityBase, LightParams {
  kind: 'light';
}

/**
 * A particle emitter placed by hand (SPEC §22.2, P1): puffs, stink lines or room fog, in the world, on a character's
 * bone or on a prop. Its params, mode, start and seed fully define the effect (deterministic); scale is always 1.
 * Fart events (P2) make transient emitters internally and are not entities.
 */
export interface EmitterEntity extends EntityBase, EmitterFields {
  kind: 'emitter';
}

/**
 * A deformable blanket (SPEC §28.2, BL1), parented to a bed prop (`parentId`); it lies on the bed's mattress and
 * follows the bed, so its own transform stays the identity. Cover, fold, side lifts and wrinkles key on the timeline.
 */
export interface BlanketEntity extends EntityBase, BlanketParams {
  kind: 'blanket';
  /** ANIME4 (SPEC §46.5): per-object Anime style overrides; absent = auto. */
  styleOverrides?: StyleOverrides;
}

export type Entity = PropEntity | CharacterEntity | CameraEntity | LightEntity | EmitterEntity | BlanketEntity;

export type WallSide = 'north' | 'south' | 'east' | 'west';

/**
 * One wall look: paint color, or a wall texture when wallpaperId is set (a wallpaper or, SCN1, a wall finish such as
 * brick or tiles; tintable textures are tinted by wallpaperColor).
 */
export interface WallFinish {
  paint: string;
  wallpaperId: string | null;
  wallpaperColor: string;
}

/** Room surfaces (SPEC §9.3): stored per surface; texture ids are manifest ids. */
export interface RoomSurfaces {
  floor: { materialId: string; color?: string };
  /** The walls' finish; SCN1 (SPEC §37.1): `overrides` gives single walls (an accent wall) their own finish. */
  walls: WallFinish & { overrides?: Partial<Record<WallSide, WallFinish>> };
}

export interface RoomInstance {
  /** Manifest id, e.g. 'room.living'. */
  assetId: string;
  surfaces: RoomSurfaces;
  /** Part II §29.6 (ceiling rule for tall stacks); the dollhouse view hides the ceiling from above anyway. */
  hideCeiling: boolean;
  /**
   * HOUSE1 (SPEC §47.2): per-room surfaces of a house (cell id → floor and/or walls), over `surfaces` (the house
   * default). Absent for single rooms.
   */
  cellSurfaces?: Record<string, Partial<RoomSurfaces>>;
}
/**
 * Lighting (SPEC §9.4): the room's preset plus user overrides. `presetId` null = the preset default ('day') when a
 * room is loaded, the studio light without one. `lamps` holds per-lamp toggles (prop id → on); absent = preset default.
 */
export interface LightingSettings {
  presetId: string | null;
  /** Multiplies every light and the environment, 0.2–2. */
  intensity: number;
  /** Added to every light's color temperature, ±2000 K (negative = warmer). */
  temperatureShiftK: number;
  lamps: Record<Id, boolean>;
  /**
   * LGT1: true once the preset's lights (and every lamp's practical light) exist as light entities. Files from before
   * LGT1 migrate with false; the app instantiates the lights (it needs the preset file and the manifest) and consumes
   * the legacy `lamps` toggles then.
   */
  presetLights: boolean;
  /**
   * LGT2 (SPEC §34.3): the environment intensity a rig sets while it is in the scene (TV glow, flashlight, party), or
   * null/absent for the preset's. Removing the rig clears it.
   */
  environmentOverride?: { rigId: Id; intensity: number } | null;
}

export type EntityKind = Entity['kind'];

/** Timeline v2 (SPEC §26.1, B14): keys and blocks in seconds; see src/animation/timeline/model.ts. */
export type { TimelineDoc } from '../animation/timeline/model.ts';

export interface RenderSettings {
  width: number;
  height: number;
  transparentBackground: boolean;
  /** ANIME2 (SPEC §46.2): the project style (absent = 'standard'); renders default to it, a newly opened project's viewport too. */
  style?: StyleId;
  /** ANIME2 (SPEC §46.3, §46.4): the Anime style's settings (absent = the defaults, the Soft slice of life look). */
  anime?: AnimeSettings;
}

/** B16 (SPEC §12): a static 3D model imported as a prop (GLB/glTF, FBX, OBJ + MTL). */
export interface ImportedModelInfo {
  format: ImportedModelFormat;
  /** Files the model references (MTL, .bin, textures), stored in the same folder as the model. */
  parts: ImportedPart[];
  /** Files the model references that were not imported with it (those materials show grey). */
  missing: string[];
  /** The model's materials after import (unique names, editable slots): original color (sRGB hex), roughness, metalness. */
  materials: ImportedMaterialInfo[];
  /** Bounding box size in meters at scale 1 (the pivot is the bottom centre). */
  size: Vec3;
  triangles: number;
  /** The uniform scale auto-scale chose on import (1 when it was off). */
  autoScale: number;
  /** B17 (SPEC §12): a rigged humanoid's bone mapping; absent for static models. */
  humanoid?: ImportedHumanoid;
  /** B17: the model's own animations in file order (listed in the Pose tab under "From this model"). */
  animations?: ImportedAnimation[];
}

/** B17: how an imported rig maps onto our humanoid roles (role = ss-humanoid-v1 bone name → the rig's bone). */
export interface ImportedHumanoid {
  /** Detected convention ('mixamo', 'unreal', …), 'guess' or 'custom' (edited in the mapping dialog). */
  rig: string;
  /** Share of the 20 required roles the convention found by name (0–1). */
  score: number;
  map: Record<string, string>;
  /** The rig's bone names (the mapping dialog's choices). */
  bones: string[];
  /** True once the map applies: detected automatically or confirmed in the mapping dialog. */
  confirmed: boolean;
}

export interface ImportedAnimation {
  name: string;
  duration: number;
}

export type ImportedModelFormat = 'glb' | 'gltf' | 'fbx' | 'obj';

export interface ImportedMaterialInfo {
  name: string;
  color: string;
  roughness?: number;
  metalness?: number;
}

export interface ImportedPart {
  /** Original file name (references resolve by it). */
  name: string;
  path: string;
  bytes: number;
  mime: string;
}

/**
 * A file imported into the project (SPEC §14, P3: audio; SWIM1: garment images; B16 adds models). The bytes live in the project
 * folder (or zip) at `path` (`assets/imported/<hash>/<name>`); the id is derived from the content hash, so importing
 * the same file twice reuses it.
 */
export interface ImportedFile {
  id: Id;
  /** P3: audio clips; SWIM1 (§40.3): images (PNG/JPG) used by garment looks; B16: models, WebP images. */
  kind: 'audio' | 'image' | 'model';
  /** Original file name. */
  name: string;
  mime: string;
  path: string;
  bytes: number;
  /** Audio: seconds (images: 0). */
  duration: number;
  /** Images: pixel size. */
  width?: number;
  height?: number;
  /** V1 (§31.2): audio used as a voice line: its RMS envelope file (`assets/voice/<hash>.env`, 100 Hz Float32). */
  envelope?: { path: string; rate: 100; frames: number };
  /** QR5 (§43.5): the voice line's band energies for lip sync v2 (`assets/voice/<hash>.bands`, 100 Hz × 4 Float32). */
  bands?: { path: string; rate: 100; frames: number };
  /** B16: models only. */
  model?: ImportedModelInfo;
  /** B16: listed in Library → Imported until removed there (kept even while nothing uses it). */
  pinned?: boolean;
}

export interface SceneDoc {
  schemaVersion: 4;
  meta: { name: string; createdAt: string; updatedAt: string; fromTemplate?: string };
  /** The loaded room (shell + surfaces); its furniture are room-owned props in `entities`. */
  room: RoomInstance | null;
  lighting: LightingSettings;
  entities: Record<Id, Entity>;
  /** Outliner order. */
  order: Id[];
  /** The camera that renders (C1); the first camera added becomes active. Null without cameras. */
  activeCameraId: Id | null;
  timeline: TimelineDoc;
  render: RenderSettings;
  /** P3: imported files by id (audio clips reference them). Absent = none. */
  imports?: Record<Id, ImportedFile>;
  /** SND1 (§24.2): copies of the my sounds and sound groups the project uses. Absent = none. */
  sounds?: Record<Id, MySound>;
  soundGroups?: Record<Id, SoundGroup>;
  /** P6 (§22.6): the project's custom fart presets (a shape over a built-in preset). Absent = none. */
  customPresets?: Record<Id, CustomFartPreset>;
  /**
   * QR10 (§43.10): automatic foley (per-category volumes), room acoustics and camera-relative sound in renders; absent =
   * the defaults (all on, every volume 1).
   */
  foley?: FoleySettings;
}

export const CURRENT_SCHEMA_VERSION = 4 as const;
