// An imported rigged humanoid in the scene (SPEC §12, §30.6, B17): the same runtime shape as a built-in character
// (CharacterRuntime), so placement, attachments, stacking, the timeline, look-at and talking treat it alike.
// A hidden ss-humanoid-v1 proxy skeleton is posed by the stock PoseController (default clip, layers with their masks,
// timeline blocks, tweaks, look-at, the squished struggle) and the voice lines' head nods; LiveRetarget copies it onto
// the imported bones every frame. Layer masks therefore follow the bone-role map: an imported bone moves with its role.
// Anchors and capsules sit on the mapped bones (anchor nodes carry our bones' axes); seats use the hips-height
// heuristic (the proxy is scaled to the imported hips, no marker vertices). Body, head, hair and clothes calls are
// no-ops; without a mouth morph talking bobs the head. three.js only, no React.
import { PhysicalLayer, type PhysicalFrame } from '../../animation/physical/layer.ts';
import type { RagdollStart } from '../../animation/physical/rig.ts';
import { AnimationMixer, Group, Object3D, type Quaternion, type Skeleton, type SkinnedMesh, Vector3 } from 'three';
import { DEFAULT_POSE_STATE, PoseController, type PoseState } from '../../animation/mixer/PoseController.ts';
import type { LifeRig } from '../../animation/life/rig.ts';
import type { PolishSettings } from '../../animation/polish/settings.ts';
import { LiveRetarget } from '../../animation/retarget/runtime.ts';
import type { TalkLine } from '../../animation/talk.ts';
import { restRotations } from '../../animation/tweaks/carried.ts';
import type { ImportedFile } from '../../document/types.ts';
import { instantiateImported } from '../../import/modelCache.ts';
import { measureSeatInputs } from '../../interaction/attachment/measure.ts';
import type { AttachmentPose } from '../../interaction/attachment/model.ts';
import { type SeatInputs, seatPoint } from '../../interaction/attachment/seatPoints.ts';
import { type BodyAssetSource, loadBodyAsset } from '../body/bodyAsset.ts';
import type { Sex } from '../body/params.ts';
import type { CharacterRuntime } from '../CharacterBuilder.ts';
import { TalkDriver } from '../head/TalkDriver.ts';
import { BodyProxy } from '../proxy/BodyProxy.ts';
import { NEUTRAL_ANGLES } from '../softTissue/flex.ts';
import { estimateCapsuleRadii } from './capsuleRadii.ts';
import { assembleImportedRig, createSsProxy, type ImportedRig, mouthMorphs, type SsProxy } from './importedRig.ts';
import type { SpringMode } from '../springs/poseRing.ts';
import type { CharacterClock } from '../../animation/mixer/time.ts';
import type { ArmSource } from '../../animation/reach/sources.ts';

type Vec3 = [number, number, number];

export interface ImportedBuildContext {
  assets: BodyAssetSource;
  blinkSeed?: number;
}

const V = new Vector3();
const EYE = new Vector3();

export class ImportedCharacterRuntime implements CharacterRuntime {
  readonly root = new Group();
  readonly mixer: AnimationMixer;
  readonly body: SkinnedMesh;
  readonly meshes: SkinnedMesh[];
  readonly underlayer = new Map<string, SkinnedMesh>();
  readonly proxy: BodyProxy;
  onChange: (() => void) | null = null;
  onPending: ((ids: readonly string[]) => void) | null = null;
  /** B17: always true here (the Character panel shows the imported banner). */
  readonly imported = true;
  private readonly rig: ImportedRig;
  private readonly ss: SsProxy;
  private readonly skeleton: Skeleton;
  private readonly pose: PoseController;
  private readonly retarget: LiveRetarget;
  private readonly talk = new TalkDriver();
  private readonly mouth: Array<{ mesh: SkinnedMesh; index: number }>;
  private readonly anchors = new Map<string, Object3D>();
  private readonly headRestInverse: Quaternion | null;
  private readonly clipSex: Sex;
  private poseOverride: ((skeleton: Skeleton) => void) | null = null;
  /** ANQ3: physical responses and the ragdoll on the ss proxy. */
  private readonly physical: PhysicalLayer;
  private clock = 0;
  private mouthHeld = 0;
  private seat: { key: string; point: Vec3; inputs: SeatInputs | null } = { key: '', point: [0, 0, 0], inputs: null };

  static async build(file: ImportedFile, sex: Sex, ctx: ImportedBuildContext): Promise<ImportedCharacterRuntime> {
    const [model, asset] = await Promise.all([instantiateImported(file), loadBodyAsset(ctx.assets, sex)]);
    return new ImportedCharacterRuntime(assembleImportedRig(model, file), createSsProxy(asset), asset.idle, sex, ctx);
  }

  constructor(rig: ImportedRig, ss: SsProxy, fallback: ConstructorParameters<typeof PoseController>[0]['fallback'], sex: Sex, ctx: ImportedBuildContext) {
    this.rig = rig;
    this.ss = ss;
    this.clipSex = sex;
    this.root.name = 'character';
    this.root.add(rig.stage);
    // The proxy stands where the model stands, scaled to its hips (look-at, eyes, seats and hand props measure on it).
    ss.group.scale.setScalar(rig.hipsHeight / ss.hipsHeight);
    rig.stage.add(ss.group);
    rig.stage.updateMatrixWorld(true);
    this.skeleton = ss.skeleton;
    this.body = rig.body;
    this.meshes = rig.meshes;
    for (const mesh of this.meshes) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false; // skinned bounds do not follow the animation
    }
    // Both rigs are at rest here: the retarget measures its alignment now.
    this.retarget = new LiveRetarget({ bones: ss.skeleton.bones, space: ss.group }, { bones: rig.bones, space: rig.stage }, rig.map);
    this.headRestInverse = restRotations(ss.skeleton).get('head')?.clone().invert() ?? null;
    this.mouth = mouthMorphs(this.meshes);
    this.mixer = new AnimationMixer(ss.rig);
    this.pose = new PoseController({ mixer: this.mixer, skeleton: ss.skeleton, source: ctx.assets, sex, fallback, seed: ctx.blinkSeed ?? 0 });
    this.physical = new PhysicalLayer(ss.skeleton, ctx.blinkSeed ?? 1);
    this.pose.onChange = () => this.onChange?.();
    this.proxy = new BodyProxy((name) => this.boneWorld(name));
    const roleOf = new Map(Object.entries(rig.map).map(([role, bone]) => [bone, role]));
    this.root.updateMatrixWorld(true);
    this.proxy.setRadii(estimateCapsuleRadii(rig.body, (bone) => roleOf.get(bone), (role) => {
      const node = this.boneWorld(role);
      return node ? (node.getWorldPosition(V), [V.x, V.y, V.z]) : null;
    }, rig.height));
  }

  /** The imported model's record id and the clip set in use (CharacterView rebuilds when they change). */
  get clipSet(): Sex {
    return this.clipSex;
  }

  applyBody(): void {
    // Imported bodies have no sliders.
  }

  seatPoint(family: AttachmentPose): Vec3 {
    const key = `${family}|${this.pose.revision}`;
    if (this.seat.key === key) return this.seat.point;
    this.pose.poseAtClipStart(this.root);
    const inputs = measureSeatInputs({ root: this.root, body: this.body, skeleton: this.skeleton, markers: [], clipSeat: this.pose.info?.seatPoint });
    this.pose.update(this.clock, 0, null, this.root);
    this.retarget.apply();
    this.seat = { key, point: seatPoint(family, inputs), inputs };
    return this.seat.point;
  }

  seatInputs(family: AttachmentPose): SeatInputs {
    this.seatPoint(family);
    return this.seat.inputs ?? { clipPoint: null, pelvis: null, markers: {} };
  }

  /**
   * A bone by our name: on mapped roles, a node on the imported bone with our bone's axes and the proxy's scale (stack
   * anchors, emitters and attachments use bone-space offsets authored on our bodies); else the proxy's bone.
   */
  boneWorld(name: string): Object3D | undefined {
    const cached = this.anchors.get(name);
    if (cached) return cached;
    const boneName = this.rig.map[name];
    const bone = boneName ? this.rig.bones.find((b) => b.name === boneName) : undefined;
    const rotation = bone ? this.retarget.anchorRotation(bone.name) : null;
    if (!bone || !rotation) return this.skeleton.getBoneByName(name);
    const node = new Object3D();
    node.name = `anchor:${name}`;
    node.quaternion.copy(rotation);
    this.rig.stage.updateMatrixWorld(true);
    const boneScale = bone.getWorldScale(V).x / this.rig.stage.getWorldScale(EYE).x;
    node.scale.setScalar(this.ss.group.scale.x / (Math.abs(boneScale) > 1e-9 ? boneScale : 1));
    node.userData.entityId = this.root.userData.entityId;
    bone.add(node);
    node.updateMatrixWorld(true);
    this.anchors.set(name, node);
    return node;
  }

  /** BLQ1: animation clip loads in flight and finished so far (the cloth recorder waits for them). */
  get clipLoads(): { pending: number; finished: number } {
    return { pending: this.pose.pendingLoads, finished: this.pose.finishedLoads };
  }

  /** PERF5: nothing loads or crossfades (demand frames). */
  isSettled(): boolean {
    return this.pose.settled;
  }

  /** PERF5/PERF7: imported characters have no spring windows and pose every frame. */
  setSpringMode(_mode: SpringMode): void {}

  get springsPending(): boolean {
    return false;
  }

  setSkipUnchanged(_on: boolean): void {}

  /** ANIME1 (SPEC §46.1): 'scene' finishes clip-swap crossfades at once (renders, Final idle, measure steps). */
  setClock(clock: CharacterClock): void {
    this.pose.clock = clock;
  }

  /** ANIME1: running crossfades finish and the polish forgets its measured decays (a render's first step). */
  resync(): void {
    this.pose.resync();
  }

  applyPose(pose: Partial<PoseState>): Promise<void> {
    return this.pose.setPose({ ...DEFAULT_POSE_STATE, ...pose });
  }

  setTimeline(layers: Parameters<PoseController['setTimeline']>[0], fps: number): void {
    this.pose.setTimeline(layers, fps);
  }

  /** QR3: Motion polish (the imported rig shares the pose runtime). */
  /** QR4: Life and gaze need the built-in rig (eyes mesh, finger rig); imported humanoids keep their own idle. */
  setLife(): void {}

  /** QR5: Face detail needs the built-in unit morphs (imported humanoids keep the head bob). */
  setFaceDetail(): void {}

  get faceDebug(): Readonly<Record<string, number>> {
    return {};
  }

  get lifeDebug(): LifeRig['last'] {
    return { gaze: null, duck: 1, eyes: { l: { yaw: 0, pitch: 0 }, r: { yaw: 0, pitch: 0 } } };
  }

  /** QR6: fart performances need the built-in rig (imported humanoids get none). */
  setFartTargets(): void {}

  get fartDebug(): null {
    return null;
  }

  setPolish(settings: PolishSettings): void {
    this.pose.setPolish(settings);
  }

  setTalk(lines: readonly TalkLine[]): void {
    this.talk.set(lines);
  }

  get hasMouthMorph(): boolean {
    return this.mouth.length > 0;
  }

  setSkin(): void {}

  /** Follow-up #45: imported models keep their own textures (no makeup mask). */
  setMakeup(): void {}

  setEvents(): void {}

  setCloseUp(): void {}

  get clip(): PoseController['info'] {
    return this.pose.info;
  }

  get clipId(): string {
    return this.pose.clipId;
  }

  /** Follow-up #44 (runtime reach): imported humanoids have no limb rig and get no runtime reach. */
  get armSources(): readonly ArmSource[] {
    return [];
  }

  playedClipId(clipId: string): string {
    return this.pose.playedClipId(clipId);
  }

  /** The eyes: 7.5 cm above and 6 cm in front of the head joint (scaled like the proxy), as for our bodies. */
  eyePosition(out: Vector3): Vector3 {
    const head = this.boneWorld('head');
    if (!head || !this.headRestInverse) return out.set(0, this.rig.height * 0.93, 0);
    head.updateWorldMatrix(true, false);
    return head.localToWorld(out.set(0, 0.075, 0.06).applyQuaternion(this.headRestInverse));
  }

  /** Only the mouth slider applies (on rigs with a mouth morph). */
  applyHead(head: { mouthOpen: number }): void {
    this.mouthHeld = Math.min(1, Math.max(0, head.mouthOpen));
  }

  beardReady(): Promise<void> {
    return Promise.resolve();
  }

  applyHair(): Promise<void> {
    return Promise.resolve();
  }

  applyOutfit(): Promise<void> {
    return Promise.resolve();
  }

  applyUnderlayer(): Promise<void> {
    return Promise.resolve();
  }

  setGarmentPose(): void {}

  setMaskEnabled(): void {}

  setBareChestEnabled(): void {}

  get wornGarments(): string[] {
    return [];
  }

  get height(): number {
    return this.rig.height;
  }

  get sex(): Sex {
    return this.clipSex;
  }

  get triangles(): number {
    return this.meshes.reduce((sum, m) => sum + Math.round((m.geometry.index ? m.geometry.index.count : m.geometry.getAttribute('position').count) / 3), 0);
  }

  setDetail(): void {}

  /** PERF10: imported models are not subdivided (nothing to wait for). */
  detailShortfall(): { waiting: number; failed: number } {
    return { waiting: 0, failed: 0 };
  }

  setSoftTissue(): void {}

  setStruggle(weight: number, seed: number): void {
    this.pose.setStruggle(weight, seed);
  }

  /** Follow-up #44: keeps the head within ±`yaw` degrees of the chest (null = free). */
  setHeadLimit(yaw: number | null): void {
    this.pose.setHeadLimit(yaw);
  }

  /** ANQ3: the physical layer on the ss proxy (retargeted with the rest; no head bob: no FLESH1 ring here). */
  setPhysical(frame: PhysicalFrame | null): void {
    this.physical.set(frame);
  }

  get physicalDebug(): PhysicalLayer['last'] {
    return this.physical.last;
  }

  ragdollStartAt(t: number): RagdollStart {
    return this.physical.startAt(() => this.pose.updateAside(t, this.root), this.root);
  }

  posedAt<T>(t: number, fn: () => T): T {
    return this.physical.posed(() => this.pose.updateAside(t, this.root), this.root, fn);
  }

  applyRagdoll(start: RagdollStart, points: ArrayLike<number>, weight: number): void {
    if (!(weight > 0)) return;
    this.physical.ragdoll(start, points, weight, this.root);
    this.retarget.apply();
  }

  setBreathing(): void {}

  /** QR2: the foot and hand layers need our own rig; imported humanoids keep their clips' feet and fingers. */
  readonly limbRig: boolean = false;

  setHands(): void {}

  /** Follow-up #45 (§49.3): the keyed hand prop at the playhead (the pose controller holds it as for built-in bodies). */
  setHandProp(choice: PoseState['handProp']): void {
    this.pose.setHandProp(choice);
  }

  applyHandShape(): void {}

  palmAxes(): null {
    return null;
  }

  setWalkTimes(fn: ((blockId: string, t: number) => number | null) | null): void {
    this.pose.setBlockTimes(fn);
  }

  setLivingEnabled(): void {}

  setPoseOverride(apply: ((skeleton: Skeleton) => void) | null): void {
    this.poseOverride = apply;
  }

  get livingAngles(): typeof NEUTRAL_ANGLES {
    return NEUTRAL_ANGLES;
  }

  writeSoftTissue(): void {}

  setHairMotion(): void {}

  writeHair(): void {}

  setHairMotionEnabled(): void {}

  get hairRig(): { kind: string; chains: number } {
    return { kind: 'none', chains: 0 };
  }

  setClothMotion(): void {}

  writeCloth(): void {}

  setClothMotionEnabled(): void {}

  get clothRig(): { chains: number } {
    return { chains: 0 };
  }

  get softContacts(): [] {
    return [];
  }

  setSoftEnabled(): void {}

  get seatSink(): number {
    return 0.01;
  }

  get detailCost(): [number, number, number] {
    const t = this.triangles;
    return [t, t, t];
  }

  renderSmooth(): void {}

  update(dt: number, t?: number, look: Vector3 | null = null): void {
    this.clock = t ?? this.clock + dt;
    this.pose.update(this.clock, dt, look, this.root);
    this.poseOverride?.(this.skeleton);
    if (this.physical.amount > 0) {
      const layers = this.pose.layerWeights;
      this.physical.apply(this.clock, this.root, {
        sit: this.pose.baseShare((_, info) => info?.posture === 'sit'), lean: 0, upper: layers.upper, head: layers.head, chest: null,
      });
    }
    // V1: head nods while talking; without a mouth morph the head bobs with the mouth curve (SPEC §31.4).
    const morph = this.talk.active && this.hasMouthMorph;
    this.talk.sample(this.clock, this.talk.active && !morph);
    this.talk.pose(this.skeleton, this.root);
    this.retarget.apply();
    const open = Math.max(this.mouthHeld, this.talk.mouth);
    for (const { mesh, index } of this.mouth) {
      const values = mesh.morphTargetInfluences;
      if (values) values[index] = open;
    }
  }

  tag(entityId: string): void {
    this.root.userData.entityId = entityId;
    this.root.traverse((node: Object3D) => {
      node.userData.entityId = entityId;
    });
  }

  dispose(): void {
    this.onChange = null;
    this.onPending = null;
    this.pose.dispose();
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.mixer.getRoot());
    for (const node of this.anchors.values()) node.removeFromParent();
    this.root.removeFromParent();
  }
}
