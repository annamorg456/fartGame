// CharacterBuilder (SPEC §5.7): plain data in, three.js objects out. No React, no store.
//   const runtime = await CharacterBuilder.build(entity, { assets });
//   runtime.applyBody(entity.body);   // morphs + joint offsets + height + ground (sync, cheap)
//   runtime.applyHead(entity.head);   // face blend, expression, skin/eye/brow tints, stubble, beard (B6, sync)
//   await runtime.applyHair(entity.hair);  // style mesh (async swap, never bald in between), color, roots (B6)
//   await runtime.applyOutfit(entity.outfit); // B7: lazy garment loads, one atomic swap, mask union, underlayer rule;
//                                             // B8: garment looks, outerwear over tops and hats over hair (pair masks)
//   await runtime.applyUnderlayer(entity.underlayer); // SWIM2: underlayer styles (lazy pieces, one swap) and looks
//   void runtime.applyPose(entity.pose);    // B9: default clip, speed, offset, tweaks, hand prop (clips load lazily)
//   runtime.update(dt, t, lookTarget);      // B9: pose at scene time t, correctives, look-at; idle blinks
//   runtime.seatPoint('sit');               // ATT1: the attachment seat point at clip time 0 (cached)
//   runtime.seatInputs('sit');              // B10: the measured markers behind it (contact solver, cached)
//   runtime.proxy.capsules();               // B10: body proxy capsules on the posed bones (SPEC §28.3)
//   runtime.setDetail(level, morph); runtime.renderSmooth(gl); // SMOOTH1: subdivision level + per-frame passes
//   runtime.writeSoftTissue(candidates, capsules);  // FLESH1: contacts + settle offsets, after placement, before render
//   runtime.setBreathing(amount);           // FLESH2: DQS, correctives, flex, breathing, creases, pressure marks
//   runtime.setTalk(lines);                 // V1: voice lines move the mouth and nod the head (SPEC §31)
//   runtime.setLife(settings, plan, speakerAt); // QR4: idle life, fidget ducking, gaze, eyes and state blinks
//   runtime.setSpringMode(mode); runtime.setSkipUnchanged(on);  // PERF7: spring windows and the dirty signature
//   runtime.setClock('scene'); runtime.resync();  // ANIME1: pure of scene time; a render starts without frame history
//   runtime.setClothMotion(amount); runtime.writeCloth(frame);  // QR9: garment spring chains, gusts and wrinkles
//   runtime.root / runtime.mixer / runtime.dispose()
import {
  AnimationMixer, Group, type Material, type MeshDistanceMaterial, type MeshStandardMaterial, type MeshDepthMaterial,
  type Object3D, SkinnedMesh, type Skeleton, Vector3, type WebGLRenderer,
} from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { bareChestInfluences } from './body/bareChest.ts';
import { type BodyAsset, type BodyAssetSource, loadBodyAsset } from './body/bodyAsset.ts';
import { applyJointOffsets, captureJointRest, type JointRest } from './body/jointOffsets.ts';
import { lowestPoint, standingHeight } from './body/meta.ts';
import { type BodyParams, bodyInfluences, type Sex } from './body/params.ts';
import { type HairFrame, HairMotion } from './hair/HairMotion.ts';
import { HairSlot } from './hair/HairSlot.ts';
import { patchHairPush } from './materials/contactPush.ts';
import { patchGarmentWrinkles } from './materials/clothShader.ts';
import { annotateGarment, type ClothFrame, ClothMotion } from './outfit/ClothMotion.ts';
import { blinkAt } from './head/blink.ts';
import { HeadLook } from './head/HeadLook.ts';
import { TalkDriver } from './head/TalkDriver.ts';
import type { TalkLine } from '../animation/talk.ts';
import { DEFAULT_HAIR, DEFAULT_HEAD, type HairParams, type HeadParams, headInfluences } from './head/params.ts';
import { FaceDriver } from './head/FaceDriver.ts';
import { DEFAULT_FACE_DETAIL, type FaceDetailSettings } from './head/faceDetail.ts';
import type { ClipBlock, SceneEvent } from '../animation/timeline/model.ts';
import { type GarmentLook, resolveLook } from './materials/garmentLook.ts';
import { importedImageLoader } from './materials/garmentImages.ts';
import { patternLoader, weaveLoader } from './materials/garmentPatterns.ts';
import { SkinController } from './materials/skinController.ts';
import { DEFAULT_SKIN_PARAMS, type SkinParams } from './materials/skinDetail.ts';
import { DEFAULT_MAKEUP, type MakeupParams } from './materials/makeup.ts';
import { bindGarmentToSkeleton } from './outfit/bindGarment.ts';
import { garmentCatalog } from './outfit/catalog.ts';
import { type BodyMask, createBodyMask, maskedDepthMaterial, maskedDistanceMaterial, patchMaskedMaterial } from './outfit/maskMaterial.ts';
import { outfitFrame } from './outfit/outfitState.ts';
import { OutfitSlots } from './outfit/OutfitSlots.ts';
import { type OverlapMap, OutfitContacts } from './outfit/outfitContacts.ts';
import { readArray } from './hair/hairGeometry.ts';
import { UnderlayerSlots } from './outfit/UnderlayerSlots.ts';
import type { UnderlayerParams } from '../document/types.ts';
import { EMPTY_OUTFIT, normalizeOutfit, type Outfit } from './outfit/rules.ts';
import { DEFAULT_POSE_STATE, PoseController, type PoseState } from '../animation/mixer/PoseController.ts';
import { measureSeatInputs } from '../interaction/attachment/measure.ts';
import type { AttachmentPose } from '../interaction/attachment/model.ts';
import { type SeatInputs, seatPoint } from '../interaction/attachment/seatPoints.ts';
import type { PolishSettings } from '../animation/polish/settings.ts';
import { garmentPoseWeights } from './outfit/poseCorrectives.ts';
import { BodyProxy } from './proxy/BodyProxy.ts';
import { CharacterSubdiv } from './subdiv/CharacterSubdiv.ts';
import { stageObjects } from './staging.ts';
import { morphSlots } from './softTissue/correctiveMorphs.ts';
import type { Capsule } from './proxy/capsules.ts';
import type { ContactPrimitive, ResolvedContact } from './softTissue/contacts.ts';
import type { LivingBody } from './softTissue/LivingBody.ts';
import { SoftTissue } from './softTissue/SoftTissue.ts';
import type { SmoothPassOptions } from './subdiv/deformPass.ts';
import type { Level } from './subdiv/lod.ts';
import { PoseSkip } from './poseSkip.ts';
import { CharacterSprings } from './springs/characterSprings.ts';
import type { SpringMode } from './springs/poseRing.ts';
import type { CharacterClock } from '../animation/mixer/time.ts';
import type { ArmSource } from '../animation/reach/sources.ts';
import { springCounters } from './springs/stats.ts';
import { PhysicalLayer, type PhysicalFrame } from '../animation/physical/layer.ts';
import type { RagdollStart } from '../animation/physical/rig.ts';
import { type HandFrame, HandLayer } from '../animation/hands/handLayer.ts';
import type { HandShape } from '../animation/hands/fingers.ts';
import { SOFT_REGIONS } from './softTissue/regions.ts';
import { type LifePlan, lifePosture, LifeRig } from '../animation/life/rig.ts';
import type { LifeSettings } from '../animation/life/settings.ts';
import { restRotations } from '../animation/tweaks/carried.ts';
import { EyeGaze } from './head/eyeGaze.ts';
import { FartRig } from '../animation/fartPerformance/rig.ts';
import { isPerformanceClip } from '../animation/fartPerformance/blocks.ts';
import { isSmellClip } from '../animation/reactions/smellBlocks.ts';
import { CROSS_DEG, extraAt } from '../animation/reactions/extras.ts';

/** ANQ3: the FLESH1 anchors the head bob follows (both chest regions). */
const CHEST_REGIONS: readonly number[] = [SOFT_REGIONS.indexOf('chest_l'), SOFT_REGIONS.indexOf('chest_r')];
/** ANQ3: clips of leaning on something (the lean weight transfer). */
const isLeanClip = (clipId: string): boolean => /^clip\.lean_/.test(clipId);

export interface CharacterSpec {
  source: { type: 'builtin'; sex: Sex };
  body: BodyParams;
}

export interface BuildContext {
  assets: BodyAssetSource;
  /** Seed of the idle blinks (stable per entity, SPEC §31.4). */
  blinkSeed?: number;
}

const PELVIS = 'pelvis';
/** QR7: the eye catchlight without tears (createEyeUniforms' default). */
const BASE_CATCH = 0.55;
const SMELL_HEAD = new Vector3();

export const CharacterBuilder = {
  async build(spec: CharacterSpec, ctx: BuildContext): Promise<BuiltinCharacterRuntime> {
    const asset = await loadBodyAsset(ctx.assets, spec.source.sex);
    const runtime = new BuiltinCharacterRuntime(asset, ctx);
    runtime.applyBody(spec.body);
    return runtime;
  },
};

/**
 * What views, drivers and tools use of a character runtime: the public members of the built-in runtime. B17: imported
 * humanoids implement the same shape (src/character/imported/ImportedRuntime.ts).
 */
export type CharacterRuntime = { [K in keyof BuiltinCharacterRuntime]: BuiltinCharacterRuntime[K] };

export class BuiltinCharacterRuntime {
  /** Mount this. Its scale is the height; its y offset keeps the feet on the floor. */
  readonly root = new Group();
  readonly mixer: AnimationMixer;
  readonly body: SkinnedMesh;
  readonly meshes: SkinnedMesh[] = [];
  /** The worn underlayer pieces by id (SWIM2: only the chosen styles exist on the character). */
  readonly underlayer: Map<string, SkinnedMesh>;
  /** Body proxy capsules (SPEC §28.3): radii follow the body sliders, segments the posed bones. */
  readonly proxy: BodyProxy;
  /** Called after an async change (hair, beard or outfit swap), e.g. to refresh stats. */
  onChange: (() => void) | null = null;
  /** Garments still downloading for this character (Clothes tab spinners); empty when done. */
  onPending: ((ids: readonly string[]) => void) | null = null;
  private readonly skeleton: Skeleton;
  private readonly rest: JointRest;
  private readonly mask: BodyMask;
  /** SMOOTH1 (SPEC §5.9): body and garments subdivided after deforming. */
  private readonly subdiv: CharacterSubdiv;
  /** FLESH1 (SPEC §39.2): secondary motion and contact dents in the skinning (body, garments, shadows, deform pass). */
  private readonly soft: SoftTissue;
  private readonly look: HeadLook;
  /** SKIN1 (SPEC §39.1): skin bakes, Finish/Softness, close-up face, contact capsules, blood flow. */
  private readonly skinLook: SkinController;
  private readonly hair: HairSlot;
  private readonly beard: HairSlot;
  /** HAIR1 (SPEC §42): spring chains, tip wobble, wind, gusts and templated moves of the worn style. */
  private readonly hairMotion: HairMotion;
  /** QR9 (SPEC §43.9): spring chains of loose garments and ties, gusts, dynamic wrinkles. */
  private readonly cloth: ClothMotion;
  private readonly outfit: OutfitSlots;
  /** CLOTH3 (SPEC §40.6): contact shadows next to the worn hems (skin) and under outer layers (garments). */
  private readonly contacts: OutfitContacts;
  /** CLOTH3: the body's bind-space positions (fold slack), read once. */
  private bodyBind: Float32Array | null = null;
  /** SWIM2 (SPEC §40.4): the chosen underlayer pieces and their looks. */
  private readonly under: UnderlayerSlots;
  private readonly source: BodyAssetSource;
  private maskEnabled = true;
  private looks = new Map<string, GarmentLook | undefined>();
  /** Follow-up #34: underlayer pieces taken off. */
  private bare: ReadonlySet<string> = new Set();
  /** BARE1: the chest is bare (top underlayer off, nothing over the upper body): the smooth-chest shapes are on. */
  private bareTop = false;
  /** QA only (BARE1 review sheets): false shows the bare chest as built, without the smooth-chest shapes. */
  private bareChestShapes = true;
  private readonly hatBits = { value: 0 };
  private lift = 0;
  private scale = 1;
  private readonly owned: Array<Material | { dispose(): void }> = [];
  private readonly pose: PoseController;
  private readonly blinkSeed: number;
  private bodyInf: Record<string, number> = {};
  private headInf: Record<string, number> = {};
  private poseInf: Record<string, number> = { pose_sit: 0, pose_lie: 0 };
  private head: HeadParams = DEFAULT_HEAD;
  private hairParams: HairParams;
  private clock = 0;
  /** PERF7: FLESH1 and HAIR1 windows over the shared pose ring (profile.springs; PERF5's 'frozen' is one mode). */
  private readonly springs: CharacterSprings;
  /** ANQ3 (SPEC §44.6): physical responses and the ragdoll on the skeleton. */
  private readonly physical: PhysicalLayer;
  private physicalInputs: PhysicalFrame | null = null;
  /** QR2 (SPEC §43.2): fitted grips, hand poses and the relax floor on the fingers. */
  private readonly hands: HandLayer;
  /** QR4 (SPEC §43.4): idle life, gaze, the eyes and the state blinks. */
  private readonly life: LifeRig;
  private lifeInputs: { settings: LifeSettings | null; plan: LifePlan | null } = { settings: null, plan: null };
  /** QR6 (SPEC §43.6): the fart performances' body blocks (procedural, after the idle life). */
  private readonly fart: FartRig;
  /** QR7 (SPEC §43.7): the smell reactions' markers (green face, watering eyes, crossed eyes, holding breath). */
  private smellMarks: ClipBlock[] = [];
  private walkTimes: ((blockId: string, t: number) => number | null) | null = null;
  /** QR2: the viewport's foot and hand layers work on this rig's bones (imported humanoids: false). */
  readonly limbRig: boolean = true;
  /** PERF7: the dirty signature (profile.poseSkipUnchanged) and what the setters changed since the last update. */
  private readonly skip: PoseSkip;
  private skipUnchanged = false;
  private inputEpoch = 0;
  private readonly lastInputs = { soft: Number.NaN, breathing: Number.NaN, hair: Number.NaN, cloth: Number.NaN, struggle: Number.NaN, seed: Number.NaN, headLimit: Number.NaN };
  /** V1: voice lines (mouth and head nods, SPEC §31). */
  private readonly talk = new TalkDriver();
  /** QR5 (SPEC §43.5): presets, units, accompaniment, micro-expressions, lip sync v2, lids and blinks. */
  private readonly face: FaceDriver;
  private faceKey = '';
  private heightM = 0;
  /** Bumped by body and outfit changes (the floor lift moves the seat point too). */
  private shapeRevision = 0;
  private seat: { key: string; point: [number, number, number]; inputs: SeatInputs | null } = { key: '', point: [0, 0, 0], inputs: null };
  /** Posture whose garment correctives are applied (B10). */
  private garmentPosture: string | undefined = 'none';
  private poseOverride: ((skeleton: Skeleton) => void) | null = null;
  /** The beard swap started by the last applyHead (offline renders wait for it). */
  private beardLoad: Promise<void> = Promise.resolve();

  constructor(private readonly asset: BodyAsset, ctx: Pick<BuildContext, 'assets' | 'blinkSeed'>) {
    const rig = cloneSkinned(asset.body.scene);
    this.root.name = 'character';
    this.root.add(rig);
    const body = rig.getObjectByName('body');
    if (!(body instanceof SkinnedMesh)) throw new Error('Body mesh missing');
    this.body = body;
    this.blinkSeed = ctx.blinkSeed ?? 1;
    this.source = ctx.assets;
    this.hairParams = DEFAULT_HAIR[asset.sex];
    this.proxy = new BodyProxy((name) => this.skeleton.getBoneByName(name));
    // One skeleton per character, with its own inverse bind matrices (SkeletonUtils shares them with the cache, and
    // joint offsets rewrite them). Head parts, hair and garments are bound to it, so offsets move everything together.
    this.skeleton = body.skeleton;
    this.skeleton.boneInverses = this.skeleton.boneInverses.map((m) => m.clone());
    this.rest = captureJointRest(this.skeleton);

    const parts: SkinnedMesh[] = [];
    rig.traverse((node) => {
      if (node instanceof SkinnedMesh && node !== body) {
        bindGarmentToSkeleton(node, this.skeleton);
        parts.push(node);
        this.meshes.push(node);
      }
    });
    // Body masking (SPEC §6.4): shared split geometry, per-character cell texture, patched skin + shadow materials.
    this.mask = createBodyMask(asset.split.userData.maskCellCount as number);
    this.owned.push(this.mask);
    body.geometry = asset.split;
    const skin = this.own((body.material as MeshStandardMaterial).clone());
    skin.roughness = 0.55;
    this.skinLook = new SkinController(skin, ctx.assets, asset.sex, { set: (texture, rect) => this.look.setCloseUpFace(texture, rect) });
    patchMaskedMaterial(skin, this.mask);
    body.material = skin;
    // SKIN1: the contact occlusion reads the posed capsules right before the body draws (attachments are placed after
    // update(), so this is the only point where the world transforms are final).
    body.onBeforeRender = () => this.skinLook.setCapsules(this.proxy.capsules());
    body.customDepthMaterial = this.own<MeshDepthMaterial>(maskedDepthMaterial(this.mask));
    body.customDistanceMaterial = this.own<MeshDistanceMaterial>(maskedDistanceMaterial(this.mask));
    this.meshes.unshift(body);
    this.face = new FaceDriver(body.morphTargetDictionary?.jawOpen !== undefined, this.blinkSeed);
    this.soft = new SoftTissue({
      skeleton: this.skeleton, body, root: this.root, meta: asset.meta, sex: asset.sex,
      skin, source: ctx.assets, seed: this.blinkSeed, correctives: asset.correctives,
    });
    // BARE1: influence slots of the smooth-chest shapes (added to the shared geometry after the GLB's morphs).
    if (asset.bareChest) morphSlots(body, asset.bareChest.targets.map((t) => t.name));
    this.subdiv = new CharacterSubdiv(body, this.mask);
    for (const mesh of this.meshes) this.prepareMesh(mesh);
    // SWIM2: the default underlayer pieces now (FLESH1 prepared, double-sided, CLOTH1 lycra); styles swap in later.
    this.under = new UnderlayerSlots({
      pieces: asset.underlayer, sex: asset.sex, skeleton: this.skeleton, parent: rig, weaves: weaveLoader(ctx.assets),
      patterns: patternLoader(ctx.assets), images: importedImageLoader,
      prepare: (mesh) => {
        this.prepareMesh(mesh);
        this.soft.prepare(mesh);
        this.meshes.push(mesh);
      },
      release: (mesh) => {
        const i = this.meshes.indexOf(mesh);
        if (i >= 0) this.meshes.splice(i, 1);
        this.soft.living.release(mesh);
      },
      restyled: (mesh) => this.soft.patchMaterial(mesh),
      stage: (meshes) => this.stageMeshes(meshes),
      commit: () => this.commitOutfit(this.outfit.ids),
    });
    this.underlayer = this.under.meshes;
    this.look = new HeadLook(skin, parts, asset.agedSkin, (item) => this.own(item));

    this.hairMotion = new HairMotion({ skeleton: this.skeleton, body, root: this.root });
    this.cloth = new ClothMotion({ skeleton: this.skeleton, root: this.root, joints: asset.meta.baseJoints });
    const slot = (uniforms: HeadLook['hairUniforms'], hideBits?: { value: number }, push = false): HairSlot => new HairSlot({
      source: ctx.assets, sex: asset.sex, skeleton: this.skeleton, parent: rig, uniforms, hideBits,
      prepare: (mesh, id) => {
        this.prepareMesh(mesh);
        this.touch();
        // CLIP2: hair cards are pushed out of the own neck and shoulders, the pillow and the contacts.
        if (push) this.soft.prepareHair(mesh);
        // HAIR1: the style's chains or tip wobble (beards stay rigid); its shadows move and are pushed too.
        if (push) this.hairMotion.prepare(mesh, id, ctx.assets.get(id)?.hair?.category, (m) => patchHairPush(m));
      },
      changed: () => this.onChange?.(),
      stage: (mesh) => stageObjects([mesh]),
    });
    this.hair = slot(this.look.hairUniforms, this.hatBits, true);
    this.beard = slot(this.look.beardUniforms);
    this.outfit = new OutfitSlots({
      source: ctx.assets, sex: asset.sex, skeleton: this.skeleton, parent: rig, patterns: patternLoader(ctx.assets), weaves: weaveLoader(ctx.assets),
      images: importedImageLoader,
      prepare: (mesh) => {
        this.prepareMesh(mesh);
        this.soft.prepare(mesh);
        // QR9: the garment's chains, chain links and wrinkle zones (after FLESH1 widened `ssGarment`).
        this.cloth.prepare(mesh, mesh.name, ctx.assets.get(mesh.name)?.slot?.category);
        patchGarmentWrinkles(mesh.material as Material);
        // PERF3 (SPEC §45.3): opaque garments draw before the body, so early depth rejects the skin under them (the
        // same pixels: opaque surfaces with a depth test do not depend on the order).
        if (!isTransparent(mesh.material)) mesh.renderOrder = GARMENT_RENDER_ORDER;
      },
      annotate: (mesh, id) => annotateGarment(mesh, id, asset.meta.baseJoints, {
        category: ctx.assets.get(id)?.slot?.category, female: asset.sex === 'female', body: this.bodyBind ??= readArray(body, 'position', true),
      }),
      commit: (worn) => this.commitOutfit(worn),
      pending: (ids) => this.onPending?.(ids),
      stage: (meshes, ids) => this.stageGarments(meshes, ids),
    });
    this.contacts = new OutfitContacts({ sex: asset.sex, body, skin: this.skinLook.shading });
    this.commitOutfit([]);

    // Poses (B9): the clip library with the B5 idle as the fallback when the library is not installed.
    this.mixer = new AnimationMixer(rig);
    this.pose = new PoseController({ mixer: this.mixer, skeleton: this.skeleton, source: ctx.assets, sex: asset.sex, fallback: asset.idle, seed: ctx.blinkSeed ?? 0 });
    this.pose.onChange = () => {
      this.touch();
      this.onChange?.();
    };
    this.springs = new CharacterSprings({
      soft: this.soft, hair: this.hairMotion, cloth: this.cloth, root: this.root, poseAt: (at) => this.pose.update(at, 0, null, this.root),
      settled: () => this.pose.settled, revision: () => this.pose.revision,
    });
    this.skip = new PoseSkip(this.skeleton.bones);
    this.physical = new PhysicalLayer(this.skeleton, this.blinkSeed);
    this.hands = new HandLayer(this.skeleton);
    // QR4: the eyes turn by a vertex patch on this character's eye material (HeadLook cloned it above).
    const gaze = EyeGaze.create(parts.find((p) => p.name === 'eyes'));
    // QR5: cornea gloss, catchlights, the wet lid line and the eye occlusion follow the lids (eyes.ts).
    gaze?.patchDetail(this.look.eyeUniforms);
    const rest = restRotations(this.skeleton);
    this.life = new LifeRig(this.skeleton, rest, this.blinkSeed, gaze);
    // QR6: the fart performance right after the idle life (same hook: before the grip overlay and the look-at).
    this.fart = new FartRig(this.skeleton, rest);
    this.pose.setLifeHook((at) => {
      this.life.applyBody(at, {
        posture: lifePosture(this.pose.posture), walking: this.pose.baseShare((id) => id.includes('walk')), root: this.root,
      });
      this.fart.apply(at, this.root);
    });
    this.applyHead(DEFAULT_HEAD);
  }

  /** Morph influences, corrected skeleton, root-motion rest, height scale and ground offset (sync, cheap). */
  applyBody(body: BodyParams): void {
    this.touch();
    const influences = bodyInfluences(body);
    this.bodyInf = influences;
    this.setInfluences(influences);
    this.applyBareChest();
    applyJointOffsets(this.skeleton, this.rest, this.asset.meta.jointOffsets, influences);
    const p = this.skeleton.bones.find((b) => b.name === PELVIS)?.position;
    if (p) this.pose.setBody({ ...body }, [p.x, p.y, p.z]);
    const scale = body.height;
    this.scale = scale;
    this.root.scale.setScalar(scale);
    this.placeOnFloor();
    this.heightM = standingHeight(this.asset.meta, influences, scale);
    this.look.setAge(body.age);
    this.skinLook.setMuscle(body.muscle);
    this.proxy.setBody(body, this.asset.sex);
    this.soft.setBody(body);
    this.physical.setBody(body);
    this.hairMotion.invalidate();
    this.cloth.invalidate();
    this.pose.update(this.clock, 0, null, this.root); // re-evaluate the pose with the new rest
    this.shapeRevision++;
  }

  /**
   * The body point that touches the surface for an attachment pose family (SPEC §33.1), in the entity root's space:
   * measured on the posed, morphed body at clip time 0 and cached until the clip, body or outfit changes.
   */
  seatPoint(family: AttachmentPose): [number, number, number] {
    const key = `${family}|${this.shapeRevision}|${this.pose.revision}`;
    if (this.seat.key === key) return this.seat.point;
    this.pose.poseAtClipStart(this.root);
    const inputs = measureSeatInputs({
      root: this.root, body: this.body, skeleton: this.skeleton, markers: this.asset.meta.markers, clipSeat: this.pose.info?.seatPoint,
    });
    this.pose.update(this.clock, 0, null, this.root);
    this.seat = { key, point: seatPoint(family, inputs), inputs };
    return this.seat.point;
  }

  /** The measured seat inputs (markers in the entity root's space) behind seatPoint(family), cached the same way. */
  seatInputs(family: AttachmentPose): SeatInputs {
    this.seatPoint(family);
    return this.seat.inputs ?? { clipPoint: null, pelvis: null, markers: {} };
  }

  /** World matrix of a bone (attachments on characters resolve against it, SPEC §29.3), or undefined. */
  boneWorld(name: string): Object3D | undefined {
    return this.skeleton.getBoneByName(name);
  }

  /** Pose tab state (SPEC §7.4): the clip loads lazily and crossfades in; tweaks and the hand prop apply at once. */
  /** BLQ1: animation clip loads in flight and finished so far (the cloth recorder waits for them). */
  get clipLoads(): { pending: number; finished: number } {
    return { pending: this.pose.pendingLoads, finished: this.pose.finishedLoads };
  }

  /** PERF5: nothing loads or crossfades: posing again at the same scene time gives the same pose (demand frames). */
  isSettled(): boolean {
    return this.pose.settled;
  }

  /**
   * PERF7 (profile.springs): 'exact' samples every missing pose now, 'progressive' at most a few per frame (holding the
   * last offsets meanwhile), 'frozen' (PERF5, while the user drags) keeps the last offsets.
   */
  setSpringMode(mode: SpringMode): void {
    if (mode === this.springs.mode) return;
    this.springs.mode = mode;
    this.touch();
  }

  /**
   * ANIME1 (SPEC §46.1, profile.characterClock): 'scene' poses as a pure function of the scene time (clip-swap
   * crossfades finish at once); 'live' lets the editor's swaps crossfade on the frame delta.
   */
  setClock(clock: CharacterClock): void {
    if (clock === this.pose.clock) return;
    this.pose.clock = clock;
    this.touch();
  }

  /**
   * ANIME1: drops every cache earlier frames filled (the shared pose ring, the polish decays, the last-pose signature)
   * and finishes running crossfades, so the next update depends on the document and t alone (a render's first step).
   */
  resync(): void {
    this.pose.resync();
    this.springs.clear();
    this.skip.reset();
    this.touch();
  }

  /** PERF7: a spring window still holds its old offsets (the demand loop draws another frame). */
  get springsPending(): boolean {
    return this.springs.pending;
  }

  /** PERF7 (profile.poseSkipUnchanged): an update whose inputs did not change puts the last pose back. */
  setSkipUnchanged(on: boolean): void {
    if (on === this.skipUnchanged) return;
    this.skipUnchanged = on;
    this.skip.reset();
  }

  applyPose(pose: Partial<PoseState>): Promise<void> {
    this.touch();
    this.soft.invalidate();
    this.hairMotion.invalidate();
    this.cloth.invalidate();
    return this.pose.setPose({ ...DEFAULT_POSE_STATE, ...pose });
  }

  /** B14: timeline blocks per layer (SPEC §26.1); they override the Pose tab where they play. */
  setTimeline(all: Parameters<PoseController['setTimeline']>[0], fps: number): void {
    this.touch();
    // QR6: the fart performances' body blocks are posed by the FartRig, not the mixer (and give no clip signals).
    // QR7: so are the smell reactions' bodies; their markers go to the skin, the eyes and the gaze.
    const rigged = (b: ClipBlock): boolean => isPerformanceClip(b.clipId) || isSmellClip(b.clipId);
    const perf = all?.additive?.filter(rigged) ?? [];
    this.fart.setBlocks(perf);
    this.smellMarks = perf.filter((b) => isSmellClip(b.clipId) && !b.smell?.body);
    this.skinLook.setSmell(this.smellMarks);
    const layers = perf.length && all ? { ...all, additive: all.additive?.filter((b) => !rigged(b)) } : all;
    this.pose.setTimeline(layers, fps);
    this.soft.invalidate();
    // HAIR1: the Hair row's templated moves.
    this.hairMotion.invalidate();
    this.cloth.invalidate();
    this.hairMotion.setMoves(layers?.hair, fps);
    this.face.setBlocks(layers?.face, layers, fps);
    this.faceKey = '';
    this.skinLook.setTimeline(layers);
    this.soft.living.setTimeline((['base', 'upper', 'head', 'additive'] as const).flatMap((l) => [...(layers?.[l] ?? [])]));
  }

  /** QR6 (§43.6): where other characters are (Blame and waft turn toward their root). */
  setFartTargets(fn: ((id: string, out: Vector3) => Vector3 | null) | null): void {
    this.fart.setTargets(fn);
  }

  /** QR6 QA: the last summed performance frame (null when none plays). */
  get fartDebug(): FartRig['last'] {
    return this.fart.last;
  }

  /** QR3 (§43.3): the Motion polish settings (inertial blends, anticipation, overlap, posture); re-poses. */
  setPolish(settings: PolishSettings): void {
    const current = this.pose.polishSettings;
    if ((Object.keys(settings) as Array<keyof PolishSettings>).every((k) => settings[k] === current[k])) return;
    this.pose.setPolish(settings);
    this.soft.invalidate();
    this.cloth.invalidate();
    this.touch();
  }

  /** V1: the character's voice lines, ready to sample (SPEC §31). */
  setTalk(lines: readonly TalkLine[]): void {
    this.touch();
    this.talk.set(lines);
  }

  /** V1: false when no mesh has the `mouth_open` morph (talking falls back to a head bob, §31.4). */
  get hasMouthMorph(): boolean {
    return this.meshes.some((m) => m.morphTargetDictionary?.mouth_open !== undefined);
  }

  /** SKIN1: Finish and Softness at the playhead (keyframeable; uniform writes). */
  setSkin(params: SkinParams = DEFAULT_SKIN_PARAMS): void {
    this.skinLook.setParams(params);
  }

  /** Follow-up #45 (§49.5): makeup at the playhead (amounts keyframeable; the mask loads on the first non-zero one). */
  setMakeup(params: MakeupParams = DEFAULT_MAKEUP): void {
    this.look.setMakeup(params, this.source, this.asset.sex);
  }

  /** SKIN1: the character's Events row (a fart briefly flushes the cheeks). */
  setEvents(events: readonly SceneEvent[] | undefined): void {
    this.touch();
    this.skinLook.setEvents(events);
  }

  /** SKIN1: the close-up face texture on (Final mode or a close camera) or off; it loads on first use. */
  setCloseUp(on: boolean): void {
    this.skinLook.setCloseUp(on);
  }

  /** The clip playing now (manifest id) and its metadata. */
  get clip(): PoseController['info'] {
    return this.pose.info;
  }

  get clipId(): string {
    return this.pose.clipId;
  }

  /** Follow-up #44 (SPEC §48.8, runtime reach): the clips posing the arms this frame (animation/reach/apply.ts). */
  get armSources(): readonly ArmSource[] {
    return this.pose.armSources;
  }

  /** The clip this character plays for a clip id (its seeded variant: a mirrored one moves the other arm). */
  playedClipId(clipId: string): string {
    return this.pose.playedClipId(clipId);
  }

  /** World position of this character's eyes (look-at targets, SPEC §7.4). */
  eyePosition(out: Vector3): Vector3 {
    return this.pose.eyePosition(out);
  }

  /** Face blend, expression, mouth, tints, stubble (sync); the beard mesh swaps when loaded. */
  applyHead(head: HeadParams): void {
    this.touch();
    this.head = head;
    this.headInf = headInfluences(head, this.blink());
    this.setInfluences(this.headInf);
    this.faceKey = '';
    this.applyFace(this.blink());
    this.look.apply(head, this.hairParams);
    this.skinLook.setTone(head.skin);
    this.beardLoad = this.beard.set(this.asset.sex === 'male' ? head.beardId : null);
  }

  /** Resolves when the beard of the last applyHead is in place (B11: offline thumbnails). */
  beardReady(): Promise<void> {
    return this.beardLoad;
  }

  /** Hair color and roots (sync) and the style mesh (async; the old style stays until the new one is ready). */
  applyHair(hair: HairParams): Promise<void> {
    this.touch();
    this.hairParams = hair;
    this.look.apply(this.head, hair);
    const id = hair.styleId && hair.styleId.startsWith('hair.') ? hair.styleId : null;
    if (!id) this.hairMotion.clear();
    return this.hair.set(id);
  }

  /**
   * Garments (SPEC §5.7, §6): the outfit is cleaned with the rules, missing garments load lazily, and the whole outfit
   * swaps at once when they are ready (never underlayer-only in between). Looks (colors, patterns, fabrics, B8) apply
   * right away to the garments already worn and to new ones when they swap in. Resolves when the swap is done.
   */
  applyOutfit(outfit: Outfit = EMPTY_OUTFIT): Promise<void> {
    this.touch();
    this.looks = new Map(outfit.items.map((i) => [i.assetId, i.look]));
    this.bare = new Set(outfit.bare ?? []);
    const clean = normalizeOutfit({ items: outfit.items.map((i) => ({ assetId: i.assetId })) }, garmentCatalog(this.source));
    const swap = this.outfit.set(clean.items.map((i) => i.assetId));
    this.commitOutfit(this.outfit.ids);
    return swap;
  }

  /**
   * SWIM2 (SPEC §40.4): the underlayer styles and look (absent = the defaults). Looks apply at once; a new style's piece
   * loads once per sex and swaps in when ready (the old piece stays until then). Rule 5 and `bare` are unchanged.
   */
  applyUnderlayer(underlayer?: UnderlayerParams): Promise<void> {
    this.touch();
    const swap = this.under.set(underlayer);
    this.onChange?.();
    return swap;
  }

  /**
   * Pose correctives of loose garments (SPEC §6.3 step 6, B8): `pose_sit` / `pose_lie` morph weights (0–1). The active
   * pose drives them from B10 on; garments swapped in later get the same weights.
   */
  setGarmentPose(weights: { sit?: number; lie?: number }): void {
    this.touch();
    const clamp = (v: number | undefined): number => Math.min(1, Math.max(0, v ?? 0));
    this.poseInf = { pose_sit: clamp(weights.sit), pose_lie: clamp(weights.lie) };
    this.setInfluences(this.poseInf, this.outfit.meshes);
    // CLIP2: with the correctives on, loose hems are pushed onto the seat or the lap from deeper below.
    this.soft.setLoose(Math.max(this.poseInf.pose_sit ?? 0, this.poseInf.pose_lie ?? 0));
    // QR9: seated or lying, the garment chains follow the correctives instead of hanging from the hips.
    this.cloth.setLoose(Math.max(this.poseInf.pose_sit ?? 0, this.poseInf.pose_lie ?? 0));
  }

  /** QA pages only: `false` shows the skin under every garment. */
  setMaskEnabled(on: boolean): void {
    this.touch();
    this.maskEnabled = on;
    this.commitOutfit(this.outfit.ids);
  }

  /** QA pages only (BARE1 review sheets): `false` turns the smooth-chest shapes off (the chest as built). */
  setBareChestEnabled(on: boolean): void {
    this.touch();
    this.bareChestShapes = on;
    this.applyBareChest();
    this.onChange?.();
  }

  /** Garments on the character now (manifest ids). */
  get wornGarments(): string[] {
    return this.outfit.ids;
  }

  /** Standing height in metres (morphs × height scale). */
  get height(): number {
    return this.heightM;
  }

  get sex(): Sex {
    return this.asset.sex;
  }

  get triangles(): number {
    const { meta } = this.asset;
    const extra = [this.hair.mesh, this.beard.mesh, ...this.outfit.meshes].reduce((sum, m) => sum + (m ? triangleCount(m) : 0), 0);
    const under = this.under.triangles;
    return meta.body.triangles + Object.values(meta.parts).reduce((a, b) => a + b, 0) + under + extra + this.subdiv.extraTriangles;
  }

  /** SMOOTH1: subdivision level (0–2) and blend over the coarser level, for the body and every drawn garment. */
  setDetail(level: Level, morph = 1): void {
    this.subdiv.sync([this.body, ...this.underlayer.values(), ...this.outfit.meshes]);
    this.subdiv.setLevel(level, morph);
  }

  /** PERF10: smooth meshes drawn below the requested level (renders wait for them, SPEC §45.10). */
  detailShortfall(): { waiting: number; failed: number } {
    return this.subdiv.shortfall();
  }

  /** FLESH1: Soft-tissue motion at the playhead (0–1, keyframeable). */
  setSoftTissue(amount: number): void {
    if (amount !== this.lastInputs.soft) {
      this.lastInputs.soft = amount;
      this.touch();
    }
    this.soft.setAmount(amount);
  }

  /** S3 (§29.7): the squished-bottom struggle (weight 0–1 with 3+ on top; seeded per character). */
  /**
   * ANQ3 (SPEC §44.6): the physical layer's inputs at the playhead (Physicality, impulses in the character's frame, the
   * root path), from the viewport driver; applied in update() after the clips.
   */
  setPhysical(frame: PhysicalFrame | null): void {
    const last = this.physicalInputs;
    if (frame?.amount !== last?.amount || frame?.impulses !== last?.impulses || frame?.path !== last?.path) this.touch();
    this.physicalInputs = frame;
    this.physical.set(frame);
  }

  /** QR2: the finger inputs at the playhead (override, held prank prop grips), applied in update() after the clips. */
  setHands(frame: HandFrame | null): void {
    if (this.hands.set(frame)) this.touch();
  }

  /** Follow-up #45 (§49.3): the hand prop at the playhead (`character.handProp` keys); a change shows it at once. */
  setHandProp(choice: PoseState['handProp']): void {
    if (this.pose.setHandProp(choice)) this.touch();
  }

  /** QR4 (§43.4): Life and gaze settings, the plan the view derived from the document and the speaker resolver. */
  setLife(settings: LifeSettings, plan: LifePlan, speakerAt: ((id: string, out: Vector3) => Vector3 | null) | null): void {
    if (settings !== this.lifeInputs.settings || plan !== this.lifeInputs.plan) this.touch();
    this.lifeInputs = { settings, plan };
    this.life.setSettings(settings);
    this.life.setPlan(plan, speakerAt);
    this.face.setLife(settings.idle, settings.liveliness, plan.speakers);
    this.faceKey = '';
  }

  /** QR5 (§43.5): Face detail settings (intensity, asymmetry, accompaniment, micro-expressions, mouth shapes). */
  setFaceDetail(settings: FaceDetailSettings = DEFAULT_FACE_DETAIL): void {
    const current = this.face.detail;
    if ((Object.keys(settings) as Array<keyof FaceDetailSettings>).every((k) => settings[k] === current[k])) return;
    this.touch();
    this.face.setSettings(settings);
    this.faceKey = '';
  }

  /** QR5 QA: the last head morph weights (units, baked expressions, mouth, blinks, face presets). */
  get faceDebug(): Readonly<Record<string, number>> {
    return this.headInf;
  }

  /** QR4 QA: the last gaze frame, the idle duck and the eye angles. */
  get lifeDebug(): LifeRig['last'] {
    return this.life.last;
  }

  /** QR2: a hand resting on a surface drapes its fingers (the viewport, after the hand IK). */
  applyHandShape(side: 'l' | 'r', shape: HandShape, weight: number): void {
    this.hands.shape(side, shape, weight, this.pose.holding);
  }

  /** QR2: palm normal and knuckle direction of a hand in its bone's frame (wrist alignment), null until measured. */
  palmAxes(side: 'l' | 'r'): { palm: [number, number, number]; forward: [number, number, number] } | null {
    return this.hands.palm(side);
  }

  /** QR2: speed-matched walk block times (null = the clock); a new function re-poses. */
  setWalkTimes(fn: ((blockId: string, t: number) => number | null) | null): void {
    if (fn === this.walkTimes) return;
    this.walkTimes = fn;
    this.pose.setBlockTimes(fn);
    this.touch();
  }

  /** ANQ3 dev/QA: the physical layer's last rotations and context. */
  get physicalDebug(): PhysicalLayer['last'] {
    return this.physical.last;
  }

  /** ANQ3: the ragdoll's start (world points and bone rotations) on the clips posed at scene time t (put back after). */
  ragdollStartAt(t: number): RagdollStart {
    return this.physical.startAt(() => this.pose.updateAside(t, this.root), this.root);
  }

  /** ANQ3: runs `fn` with the clips posed at scene time t (stack members below a falling one), then puts them back. */
  posedAt<T>(t: number, fn: () => T): T {
    return this.physical.posed(() => this.pose.updateAside(t, this.root), this.root, fn);
  }

  /** ANQ3: a baked ragdoll frame on the bones by `weight` (after attachments placed the root, before rendering). */
  applyRagdoll(start: RagdollStart, points: ArrayLike<number>, weight: number): void {
    this.physical.ragdoll(start, points, weight, this.root);
  }

  /** ANQ3: the physical layer after the clips: what the pose controller knows (posture, lean, keyed layers, chest). */
  private applyPhysical(): void {
    if (!(this.physical.amount > 0)) return;
    const layers = this.pose.layerWeights;
    this.physical.apply(this.clock, this.root, {
      sit: this.pose.baseShare((_, info) => info?.posture === 'sit'),
      lean: this.pose.baseShare((clipId) => isLeanClip(clipId)),
      upper: layers.upper, head: layers.head,
      chest: this.springs.anchorWindow(this.clock, CHEST_REGIONS),
    });
  }

  setStruggle(weight: number, seed: number): void {
    if (weight !== this.lastInputs.struggle || seed !== this.lastInputs.seed) {
      this.lastInputs.struggle = weight;
      this.lastInputs.seed = seed;
      this.touch();
    }
    this.pose.setStruggle(weight, seed);
  }

  /** Follow-up #44: keeps the head within ±`yaw` degrees of the chest (null = free), e.g. a head inside a head box. */
  setHeadLimit(yaw: number | null): void {
    const value = yaw ?? -1;
    if (value !== this.lastInputs.headLimit) {
      this.lastInputs.headLimit = value;
      this.touch();
    }
    this.pose.setHeadLimit(yaw);
  }

  /** FLESH2: Breathing at the playhead (0–1, keyframeable). */
  setBreathing(amount: number): void {
    if (amount !== this.lastInputs.breathing) {
      this.lastInputs.breathing = amount;
      this.touch();
    }
    this.soft.living.setBreathing(amount);
  }

  /** FLESH2: QA A/B (off = plain linear skinning, no correctives, flex, breathing, creases or marks). */
  setLivingEnabled(on: boolean): void {
    this.touch();
    this.soft.living.setEnabled(on);
  }

  /** QA pages only: bone rotations applied after the clip every frame (FLESH2 key poses), or null. */
  setPoseOverride(apply: ((skeleton: Skeleton) => void) | null): void {
    this.touch();
    this.poseOverride = apply;
  }

  /** FLESH2: joint measures of the last frame (QA). */
  get livingAngles(): LivingBody['angles'] {
    return this.soft.living.angles;
  }

  /**
   * FLESH1: picks this frame's contacts among `candidates` (world planes and spheres) against this character's posed
   * `capsules` and uploads them with the settle offsets. After attachments placed the root, before rendering.
   */
  writeSoftTissue(candidates: readonly ContactPrimitive[], capsules: readonly Capsule[], hairPlanes: readonly ContactPrimitive[] = []): void {
    this.soft.setHairPlanes(hairPlanes);
    this.soft.write(candidates, capsules);
  }

  /** HAIR1: Hair motion at the playhead (0 = rigid, 1 = natural, 2 = floppy; keyframeable). */
  setHairMotion(amount: number): void {
    if (amount !== this.lastInputs.hair) {
      this.lastInputs.hair = amount;
      this.touch();
    }
    this.hairMotion.setAmount(amount);
  }

  /** HAIR1: solves the hair chains for this frame (wind, gusts, contacts); after placement, before rendering. */
  writeHair(frame: Omit<HairFrame, 't'>): void {
    this.hairMotion.write({ ...frame, t: this.clock });
  }

  /** HAIR1: QA A/B (off = the hair as modelled) and what the worn style moves on. */
  setHairMotionEnabled(on: boolean): void {
    this.touch();
    this.hairMotion.setEnabled(on);
  }

  get hairRig(): { kind: string; chains: number } {
    return { kind: this.hairMotion.rigKind, chains: this.hairMotion.chainCount };
  }

  /** QR9: Clothing motion at the playhead (0 = as skinned, 1 = natural, 2 = floppy; keyframeable). */
  setClothMotion(amount: number): void {
    if (amount !== this.lastInputs.cloth) {
      this.lastInputs.cloth = amount;
      this.touch();
    }
    this.cloth.setAmount(amount);
  }

  /** QR9: solves the garment chains and the wrinkle amounts; after writeSoftTissue (it clears the tail), before rendering. */
  writeCloth(frame: Omit<ClothFrame, 't'>): void {
    this.cloth.write({ ...frame, t: this.clock }, this.soft.living.angles);
  }

  /** QR9: QA A/B (off = garments as skinned, no wrinkles). */
  setClothMotionEnabled(on: boolean): void {
    this.touch();
    this.cloth.setEnabled(on);
  }

  /** QR9: how many chains the worn garments move on. */
  get clothRig(): { chains: number } {
    return { chains: this.cloth.chainCount };
  }

  /** FLESH1: contacts written last (QA) and the on/off switch (QA A/B). */
  get softContacts(): readonly ResolvedContact[] {
    return this.soft.contacts;
  }

  setSoftEnabled(on: boolean): void {
    this.touch();
    this.soft.setEnabled(on);
  }

  /** FLESH1: how far a seat presses into the glutes (replaces the fixed 1 cm sink of SPEC §8.3). */
  get seatSink(): number {
    return this.soft.seatSink;
  }

  /** SMOOTH1: triangles of the drawn body and garments at levels 0, 1 and 2 (the scene budget). */
  get detailCost(): [number, number, number] {
    return this.subdiv.cost();
  }

  /** SMOOTH1: the deform and stencil passes; once per frame after posing, before the scene renders. */
  renderSmooth(renderer: WebGLRenderer, passes?: Readonly<SmoothPassOptions>): void {
    this.subdiv.render(renderer, passes);
  }

  /**
   * Poses the character at scene time `t` (default: its own clock advanced by dt) and advances the idle blinks
   * (SPEC §31.4). `look` is the world point the head turns to (null = no look-at).
   */
  update(dt: number, t?: number, look: Vector3 | null = null): void {
    this.clock = t ?? this.clock + dt;
    // PERF7: nothing changed since the last full update and nothing settles: put that pose back (exact, editor only).
    const check = this.skipUnchanged && this.pose.settled && !this.springs.pending && !this.poseOverride;
    if (check) {
      if (look) this.root.updateWorldMatrix(true, false);
      if (this.skip.same(this.clock, look, this.root.matrixWorld, this.pose.revision, this.inputEpoch)) {
        this.skip.restore();
        this.root.updateMatrixWorld(true);
        springCounters.skipped++;
        springCounters.inexact++;
        return;
      }
    } else {
      this.skip.reset();
    }
    springCounters.posed++;
    // FLESH1 and HAIR1: the settle offsets come from the shared pose ring at fixed scene times (cached), then the
    // current time is posed.
    this.springs.sample(this.clock);
    this.pose.update(this.clock, dt, look, this.root);
    this.poseOverride?.(this.skeleton);
    // ANQ3: recoils, slump, lean and swing (after the clips, before the talk nods).
    this.applyPhysical();
    // QR2: grips, hand poses and the relax floor.
    this.hands.apply(this.pose.gripPose, this.pose.holding);
    // QR4: the idle life's finger fidgets.
    this.hands.fidget('l', this.life.fingerCurls('l'), this.pose.holding);
    this.hands.fidget('r', this.life.fingerCurls('r'), this.pose.holding);
    // V1: head nods while talking (additive, after the layers and the look-at).
    const morph = this.talk.active && this.hasMouthMorph;
    this.talk.sample(this.clock, this.talk.active && !morph);
    this.talk.pose(this.skeleton, this.root);
    // QR4: speaker look, the head share of glances and aversion, then the eyes (after every head motion).
    this.life.applyGaze(this.clock, {
      look, talking: this.talk.speakingAt(this.clock), embarrassed: this.expressionAt(this.clock).expr_embarrassed ?? 0, extraEyes: this.fart.eyes,
      cross: this.smellMarks.length ? CROSS_DEG * extraAt(this.smellMarks, 'cross', this.clock) : 0,
    });
    const posture = this.pose.posture;
    this.soft.living.update(this.clock, { posture, poseClipId: this.pose.clipId, clipTension: this.pose.info?.tension ?? 0 });
    if (posture !== this.garmentPosture) {
      // B10: sitting and lying clips turn on the loose-garment correctives.
      this.garmentPosture = posture;
      this.setGarmentPose(garmentPoseWeights(posture));
    }
    // SKIN1: the flush is a pure function of the scene time.
    this.skinLook.updateFlush(this.clock, (at) => this.expressionAt(at), this.pose.clipId, this.smellMarks.length ? this.smellHead() : undefined);
    // QR7: watering eyes catch more light (bounded).
    this.look.eyeUniforms.ssEdCatch.value = BASE_CATCH * (1 + (this.smellMarks.length ? 1.1 * extraAt(this.smellMarks, 'tears', this.clock) : 0));
    // QR5: the whole face (presets, units, accompaniment, micro-expressions, mouth shapes, lids) with the blinks.
    this.applyFace(this.lifeBlink(look !== null));
    if (check) this.skip.save();
  }

  /** QR7: the head's world position (the green face is centred a little above it). */
  private smellHead(): { x: number; y: number; z: number } | undefined {
    const head = this.skeleton.getBoneByName('head');
    if (!head) return undefined;
    head.getWorldPosition(SMELL_HEAD);
    return { x: SMELL_HEAD.x, y: SMELL_HEAD.y + 0.06, z: SMELL_HEAD.z };
  }

  /** PERF7: something update() reads changed (the next update poses in full). */
  private touch(): void {
    this.inputEpoch++;
  }

  /** Tags every object with the entity id (raycast hits map back to the character, SPEC §4.5). */
  tag(entityId: string): void {
    this.root.userData.entityId = entityId;
    this.root.traverse((node: Object3D) => {
      node.userData.entityId = entityId;
    });
  }

  dispose(): void {
    this.onChange = null;
    this.onPending = null;
    this.hair.dispose();
    this.hairMotion.dispose();
    this.beard.dispose();
    this.outfit.dispose();
    this.contacts.dispose();
    this.under.dispose();
    this.pose.dispose();
    this.skinLook.dispose();
    this.soft.living.dispose();
    this.subdiv.dispose();
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.mixer.getRoot());
    for (const item of this.owned) item.dispose();
    this.root.removeFromParent();
  }

  private blink(): number {
    return blinkAt(this.blinkSeed, this.clock);
  }

  /** QR4: state-dependent blinks (talking, nervous, staring, tired, relieved) and the blinks on big gaze shifts. */
  private lifeBlink(staring: boolean): number {
    const polish = this.pose.polishSettings;
    const closure = this.life.blink(this.clock, {
      talkingAt: (at) => this.talk.speakingAt(at),
      embarrassedAt: (at) => this.expressionAt(at).expr_embarrassed ?? 0,
      staring, tired: polish.posture === 'tired' ? polish.postureAmount : 0, shy: polish.posture === 'shy' ? polish.postureAmount : 0,
    }, () => this.blink());
    return Math.round(closure * 1000) / 1000;
  }

  /** Mixed preset weights at scene time t (the held expression and the Face row's curves). */
  private expressionAt(t: number): Record<string, number> {
    return this.face.presetsAt(t, this.head.expression);
  }

  /**
   * QR5 (SPEC §43.5): the face at the clock: presets and unit keys, accompaniment, micro-expressions, the mouth (lip
   * sync v2, else V1's mouth_open with the Face tab's slider), the lids following the eyes and the blink `closure`.
   * Written only when a value changed.
   */
  private applyFace(closure: number): void {
    const values = this.face.evaluate({
      t: this.clock, held: this.head.expression, mouthOpen: this.head.mouthOpen, talk: this.talk.last, blink: closure,
      eyes: this.life.last.eyes, poseClip: this.pose.clipId,
    });
    const key = Object.values(values).join(',');
    if (key === this.faceKey) return;
    this.faceKey = key;
    Object.assign(this.headInf, values);
    this.setInfluences(values);
    this.look.setFaceShading(this.face.lids, (values.jawOpen ?? 0) + 0.8 * (values.mouth_open ?? 0));
  }

  private setInfluences(influences: Record<string, number>, meshes: readonly SkinnedMesh[] = this.allMeshes()): void {
    for (const mesh of meshes) {
      const dict = mesh.morphTargetDictionary;
      const values = mesh.morphTargetInfluences;
      if (!dict || !values) continue;
      for (const [name, value] of Object.entries(influences)) {
        const i = dict[name];
        if (i !== undefined) values[i] = value;
      }
    }
  }

  private allMeshes(): SkinnedMesh[] {
    const extra = [this.hair.mesh, this.beard.mesh, ...this.outfit.meshes].filter((m): m is SkinnedMesh => !!m);
    return extra.length ? [...this.meshes, ...extra] : this.meshes;
  }

  /**
   * Applies a swapped outfit: underlayer pieces are drawn where their region is free (rule 5), the body mask is the
   * union of the drawn underlayer and the worn garments, and footwear soles lift the character off the floor.
   */
  private commitOutfit(worn: readonly string[]): void {
    this.touch();
    const frame = this.frameOf(worn);
    for (const [id, mesh] of this.underlayer) mesh.visible = frame.underlayer.includes(id);
    this.mask.setHidden(this.maskEnabled ? frame.hiddenCells : []);
    // Pair masks (B8): inner garments cull what the worn outerwear covers, the hair what the worn hat covers.
    this.outfit.restyle(this.looks, this.maskEnabled ? frame.outerBits : 0, this.updateContacts());
    for (const mesh of this.outfit.meshes) {
      this.soft.patchMaterial(mesh);
      patchGarmentWrinkles(mesh.material as Material);
    }
    this.cloth.sync(this.outfit.meshes);
    this.hatBits.value = this.maskEnabled ? frame.hatBits : 0;
    this.bareTop = frame.bareTop;
    this.applyBareChest();
    this.lift = frame.lift;
    this.placeOnFloor();
    this.shapeRevision++;
    this.onChange?.();
  }

  /**
   * CLOTH3 (SPEC §40.6): the contact maps of the worn outfit (shared per sex and worn hems, so cheap when unchanged);
   * returns the overlap maps of garments worn under others.
   */
  private updateContacts(): Map<string, OverlapMap> {
    // contacts is created right after the outfit slots; the first commit runs before it exists.
    if (!this.contacts) return new Map();
    const pieces = this.outfit.meshes.map((mesh) => {
      const slot = this.source.get(mesh.name)?.slot;
      const fabric = slot ? resolveLook(this.looks.get(mesh.name), { color: slot.color, fabric: slot.fabric, pattern: slot.pattern }).fabric : 'cotton';
      return { id: mesh.name, mesh, category: slot?.category, fabric };
    });
    const under = [...this.underlayer.values()].filter((mesh) => mesh.visible);
    return this.contacts.update(pieces, under);
  }

  /** BARE1 (SPEC §6.6): the smooth-chest shapes follow the bare chest and, for the correctives, the body morphs. */
  private applyBareChest(): void {
    const shapes = this.asset.bareChest;
    if (shapes) this.setInfluences(bareChestInfluences(shapes.targets, this.bareTop && this.bareChestShapes, this.bodyInf), [this.body]);
  }

  private frameOf(worn: readonly string[]): ReturnType<typeof outfitFrame> {
    const pieces = this.under.pieces((id) => this.asset.cellsOf.get(id));
    return outfitFrame(worn, (id) => this.source.get(id)?.slot, this.asset.sex, pieces, (id) => this.asset.cellsOf.get(id), this.bare);
  }

  /**
   * PERF11 (SPEC §45.11): new garments get the materials they will show with (look, pair masks, soft tissue) and
   * their smoothing at the current level, then pack and compile before the swap (staging.ts).
   */
  private async stageGarments(meshes: readonly SkinnedMesh[], ids: readonly string[]): Promise<void> {
    const frame = this.frameOf(ids);
    this.outfit.styleStaged(meshes, this.looks, this.maskEnabled ? frame.outerBits : 0);
    for (const mesh of meshes) {
      this.soft.patchMaterial(mesh);
      patchGarmentWrinkles(mesh.material as Material);
    }
    await this.stageMeshes(meshes);
  }

  /** PERF11: smoothing at the current level and compiled programs before new meshes swap in (staging.ts). */
  private async stageMeshes(meshes: readonly SkinnedMesh[]): Promise<void> {
    const helpers = this.subdiv.stage(meshes);
    try {
      await stageObjects([...meshes, ...helpers]);
    } finally {
      this.subdiv.unstage(meshes);
    }
  }

  /** Feet (or soles) on the floor: the lowest body point for the current morphs, plus the footwear lift. */
  private placeOnFloor(): void {
    this.root.position.y = (this.lift - lowestPoint(this.asset.meta, this.bodyInf)) * this.scale;
  }

  /** Shadows, culling, entity tag and the current morph weights for a mesh joining the character. */
  private prepareMesh(mesh: SkinnedMesh): void {
    this.touch();
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false; // skinned bounds do not follow the animation
    if (this.root.userData.entityId !== undefined) mesh.userData.entityId = this.root.userData.entityId;
    this.setInfluences({ ...this.bodyInf, ...this.headInf, ...this.poseInf }, [mesh]);
  }

  private own<T extends Material | { dispose(): void }>(item: T): T {
    this.owned.push(item);
    return item;
  }
}

/** PERF3: draw order of opaque garments (before the body's 0). */
export const GARMENT_RENDER_ORDER = -1;

function isTransparent(material: Material | Material[]): boolean {
  return (Array.isArray(material) ? material : [material]).some((m) => m.transparent);
}

function triangleCount(mesh: SkinnedMesh): number {
  const index = mesh.geometry.getIndex();
  return Math.round((index ? index.count : mesh.geometry.getAttribute('position').count) / 3);
}
