// The living body of one character (FLESH2, SPEC §39.4): measures the posed skeleton every frame and drives
// - the pose-space corrective shapes (radial-basis weights per joint group → morph influences of body and garments),
// - muscle flex and breathing (region amounts for the skinning shader, packed by SoftTissue into the bone texture),
// - the skin creases (zone weights) and pressure marks (imprints of FLESH1's contacts) of the skin shader.
// The DQS blend needs nothing per frame (living.ts). Everything is a pure function of the pose and the scene time.
// three.js only, no React.
//   living.prepare(mesh);                    // garments: region weights, DQS weights, corrective shapes
//   living.update(t, { posture, clips … });  // after posing the frame
//   living.afterContacts(contacts, capsules); // FLESH1's contacts of this frame → pressure marks
import {
  type BufferGeometry, Float32BufferAttribute, Matrix4, type MeshStandardMaterial, type Object3D, Quaternion, type Skeleton,
  type SkinnedMesh, Vector3,
} from 'three';
import type { ClipBlock } from '../../animation/timeline/model.ts';
import type { BodyAssetSource } from '../body/bodyAsset.ts';
import type { BodyMeta } from '../body/meta.ts';
import type { BodyParams, Sex } from '../body/params.ts';
import { EXERTION_CLIPS } from '../materials/bloodFlow.ts';
import { createLivingShading, creaseWeights, type LivingShading, loadWrinkles, patchSkinLiving } from '../materials/skinWrinkles.ts';
import { CAPSULES, type Capsule } from '../proxy/capsules.ts';
import { breathOffsets, DEFAULT_BREATHING } from './breathing.ts';
import type { ResolvedContact } from './contacts.ts';
import { type BodyCorrectives, morphSlots, transferCorrectives } from './correctiveMorphs.ts';
import { Rbf, rotvecOfQuat } from './correctives.ts';
import { computeDqsWeights } from './dqs.ts';
import { type FlexContext, flexOffsets, type JointAngles, NEUTRAL_ANGLES } from './flex.ts';
import type { LivingFrame } from './living.ts';
import { DQS_ATTRIBUTE, LIVING_ATTRIBUTE } from './living.ts';
import { computeLivingWeights, LIVING_COUNT, livingIndex, nearestIndices, transferByIndex } from './livingRegions.ts';
import { measureAngles } from './measure.ts';
import { type Imprint, PressureHistory } from './pressure.ts';

type Vec3 = [number, number, number];

function readArray(geometry: BufferGeometry, name: string): Float32Array | null {
  const attr = geometry.getAttribute(name);
  if (!attr) return null;
  const out = new Float32Array(attr.count * attr.itemSize);
  for (let i = 0; i < attr.count; i++) for (let c = 0; c < attr.itemSize; c++) out[i * attr.itemSize + c] = attr.getComponent(i, c);
  return out;
}

/** Living and DQS weights of a body geometry (shared per sex) and its rest positions for garment transfer. */
const bodyFields = new WeakMap<BufferGeometry, { positions: Float32Array; living: Float32Array; dqs: Float32Array }>();

function bodyField(geometry: BufferGeometry, boneNames: readonly string[], meta: BodyMeta): { positions: Float32Array; living: Float32Array; dqs: Float32Array } {
  let field = bodyFields.get(geometry);
  if (field) return field;
  const positions = readArray(geometry, 'position') ?? new Float32Array(0);
  const skinIndex = readArray(geometry, 'skinIndex');
  const skinWeight = readArray(geometry, 'skinWeight');
  const n = positions.length / 3;
  const living = skinIndex && skinWeight
    ? computeLivingWeights({ positions, skinIndex, skinWeight, boneNames, joints: meta.baseJoints })
    : new Float32Array(n * 4);
  const dqs = skinIndex && skinWeight ? computeDqsWeights(skinIndex, skinWeight, boneNames) : new Float32Array(n);
  field = { positions, living, dqs };
  bodyFields.set(geometry, field);
  if (!geometry.getAttribute(LIVING_ATTRIBUTE)) geometry.setAttribute(LIVING_ATTRIBUTE, new Float32BufferAttribute(living, 4));
  if (!geometry.getAttribute(DQS_ATTRIBUTE)) geometry.setAttribute(DQS_ATTRIBUTE, new Float32BufferAttribute(dqs, 1));
  return field;
}

/** Bone of a capsule for pressure imprints. */
const CAPSULE_BONE = new Map(CAPSULES.map((c) => [c.id, ({ pelvis: 'pelvis', spine: 'spine_02', chest: 'spine_03', head: 'head' } as Record<string, string>)[c.group] ?? c.a.bone]));
const RISING_CLIPS = /stand_?up|sitting_exit|squat|get_?up|rise/;
const SUPPORT: Record<string, number> = { stand: 1, kneel: 1, sit: 0.25, stacked: 0.4, lie_back: 0.1, lie_front: 0.1, lie_side: 0.1 };

export interface LivingOptions {
  skeleton: Skeleton;
  body: SkinnedMesh;
  root: Object3D;
  meta: BodyMeta;
  sex: Sex;
  skin: MeshStandardMaterial;
  source: BodyAssetSource;
  seed: number;
  correctives: BodyCorrectives | null;
}

export interface LivingContext {
  posture: string | undefined;
  /** The Pose tab clip and the clip info tension of the playing base clip. */
  poseClipId: string;
  clipTension: number;
}

interface Group {
  bone: number;
  parent: number;
  rbf: Rbf;
  targets: string[];
}

const M = new Matrix4();
const Q = new Quaternion();
const QP = new Quaternion();
const P = new Vector3();

export class LivingBody {
  readonly shading: LivingShading = createLivingShading();
  /** The frame SoftTissue packs into the bone texture. */
  readonly frame: LivingFrame = { on: true, values: new Float32Array(LIVING_COUNT) };
  /** Joint measures of the last update (QA). */
  angles: JointAngles = NEUTRAL_ANGLES;
  private readonly names: string[];
  private readonly groups: Group[] = [];
  private readonly targetNames: string[];
  private readonly weights: Float32Array;
  private readonly meshes = new Set<SkinnedMesh>();
  private readonly slots = new WeakMap<SkinnedMesh, { list: unknown; slots: Int16Array }>();
  private readonly pressure = new PressureHistory();
  private body: Partial<BodyParams> = {};
  private amount = DEFAULT_BREATHING;
  private blocks: ClipBlock[] = [];
  private time = 0;
  private enabled = true;
  private disposed = false;

  constructor(private readonly opts: LivingOptions) {
    this.names = opts.skeleton.bones.map((b) => b.name);
    bodyField(opts.body.geometry, this.names, opts.meta);
    this.meshes.add(opts.body);
    for (const g of opts.correctives?.groups ?? []) {
      const bone = this.names.indexOf(g.bone);
      const parent = this.names.indexOf(g.parent);
      if (bone < 0 || parent < 0 || g.samples.length === 0) continue;
      this.groups.push({ bone, parent, rbf: new Rbf(g.samples.map((s) => s.rotvec), g.sigma), targets: g.samples.map((s) => s.target) });
    }
    this.targetNames = this.groups.flatMap((g) => g.targets);
    this.weights = new Float32Array(this.targetNames.length);
    // Influence slots before the first draw (the shared geometry has more morphs than the cloned mesh's arrays).
    this.slots.set(opts.body, { list: opts.body.geometry.morphAttributes.position, slots: morphSlots(opts.body, this.targetNames) });
    patchSkinLiving(opts.skin, this.shading);
    void loadWrinkles(opts.source, opts.sex).then((texture) => {
      if (!texture || this.disposed) return;
      this.shading.ssWrinkles.value = texture;
      this.shading.ssWrinkleSize.value = (texture.image as { width?: number } | undefined)?.width ?? 1024;
      this.shading.ssHasWrinkles.value = 1;
    });
  }

  /** Region weights, DQS weights and corrective shapes for a garment or underlayer piece of this character. */
  prepare(mesh: SkinnedMesh): void {
    const geometry = mesh.geometry;
    if (!geometry.getAttribute(LIVING_ATTRIBUTE) || !geometry.getAttribute(DQS_ATTRIBUTE)) {
      const field = bodyField(this.opts.body.geometry, this.names, this.opts.meta);
      const positions = readArray(geometry, 'position') ?? new Float32Array(0);
      const near = nearestIndices(field.positions, positions, 0.12);
      geometry.setAttribute(LIVING_ATTRIBUTE, new Float32BufferAttribute(transferByIndex(field.living, 4, near.index), 4));
      geometry.setAttribute(DQS_ATTRIBUTE, new Float32BufferAttribute(transferByIndex(field.dqs, 1, near.index), 1));
    }
    if (this.opts.correctives) transferCorrectives(this.opts.body.geometry, this.opts.correctives, geometry);
    this.slots.set(mesh, { list: geometry.morphAttributes.position, slots: morphSlots(mesh, this.targetNames) });
    this.meshes.add(mesh);
  }

  /** A garment left the character. */
  release(mesh: SkinnedMesh): void {
    if (mesh !== this.opts.body) this.meshes.delete(mesh);
  }

  setBody(body: Partial<BodyParams>): void {
    this.body = body;
  }

  /** Per-character Breathing (0–1, keyframeable). */
  setBreathing(amount: number): void {
    this.amount = Number.isFinite(amount) ? Math.min(1, Math.max(0, amount)) : DEFAULT_BREATHING;
  }

  /** Clip blocks of the body layers (breathing rate, tension, rising). */
  setTimeline(blocks: readonly ClipBlock[]): void {
    this.blocks = [...blocks];
  }

  /** QA: off draws plain linear skinning without correctives, flex, breathing, creases or marks. */
  setEnabled(on: boolean): void {
    this.enabled = on;
  }

  /** Drops the pressure history (clip or timeline changes). */
  invalidate(): void {
    this.pressure.clear();
  }

  /** Measures the pose at scene time t (after posing) and updates every FLESH2 output except the marks. */
  update(t: number, ctx: LivingContext): void {
    this.time = t;
    const { root, skeleton } = this.opts;
    root.updateMatrixWorld(true);
    this.angles = measureAngles(skeleton, this.opts.meta.baseJoints);
    this.frame.on = this.enabled;
    if (!this.enabled) {
      this.weights.fill(0);
      this.writeInfluences();
      this.frame.values.fill(0);
      this.shading.ssCrease.value.fill(0);
      this.shading.ssPressCount.value = 0;
      return;
    }
    this.updateCorrectives();
    const active = this.blocks.filter((b) => t >= b.start && t <= b.start + b.length);
    const clipIds = active.length ? active.map((b) => b.clipId) : [ctx.poseClipId];
    const flex: FlexContext = {
      support: clipIds.some((id) => /crouch|squat/.test(id)) ? 1 : SUPPORT[ctx.posture ?? 'stand'] ?? 1,
      tension: Math.max(ctx.clipTension, clipIds.some((id) => EXERTION_CLIPS.test(id)) ? 0.45 : 0),
      rising: clipIds.some((id) => RISING_CLIPS.test(id)) ? 1 : 0,
    };
    flexOffsets(this.angles, flex, this.body, this.opts.sex, this.frame.values);
    const breath = breathOffsets(t, { blocks: this.blocks, poseClipId: ctx.poseClipId, seed: this.opts.seed }, this.body, this.amount);
    this.frame.values[livingIndex('breath_chest')] = breath.chest;
    this.frame.values[livingIndex('breath_belly')] = breath.belly;
    creaseWeights(this.angles, this.body.backArch ?? 0, this.shading.ssCrease.value);
  }

  /** FLESH1's contacts of this frame (world): records the pressure imprints and uploads the marks. */
  afterContacts(contacts: readonly ResolvedContact[], capsules: readonly Capsule[]): void {
    if (!this.enabled) return;
    const imprints: Imprint[] = [];
    for (const c of contacts) {
      const imp = this.imprintOf(c, capsules);
      if (imp) imprints.push(imp);
    }
    this.pressure.record(this.time, imprints);
    const marks = this.pressure.marks(this.time);
    const { skeleton } = this.opts;
    let n = 0;
    for (const m of marks) {
      const bone = skeleton.bones[m.bone];
      if (!bone) continue;
      P.set(...m.local).applyMatrix4(bone.matrixWorld);
      this.shading.ssPressA.value[n]!.set(P.x, P.y, P.z, m.radius);
      this.shading.ssPressB.value[n]!.set(m.pale, m.pink, 0, 0);
      n++;
    }
    this.shading.ssPressCount.value = n;
  }

  dispose(): void {
    this.disposed = true;
    this.meshes.clear();
  }

  private updateCorrectives(): void {
    const { skeleton } = this.opts;
    let k = 0;
    for (const g of this.groups) {
      restRelative(skeleton, g.parent, QP);
      restRelative(skeleton, g.bone, Q);
      Q.premultiply(QP.invert());
      const out = this.weights.subarray(k, k + g.targets.length);
      g.rbf.weights(rotvecOfQuat([Q.x, Q.y, Q.z, Q.w]), out);
      k += g.targets.length;
    }
    this.writeInfluences();
  }

  private writeInfluences(): void {
    if (this.targetNames.length === 0) return;
    for (const mesh of this.meshes) {
      // Garments still loading or already swapped out are not in the rig.
      if (!mesh.parent) continue;
      const list = mesh.geometry.morphAttributes.position;
      let entry = this.slots.get(mesh);
      if (!entry || entry.list !== list || (list && entry.slots.length !== this.targetNames.length)) {
        entry = { list, slots: morphSlots(mesh, this.targetNames) };
        this.slots.set(mesh, entry);
      }
      const influences = mesh.morphTargetInfluences;
      if (!influences) continue;
      for (let i = 0; i < entry.slots.length; i++) {
        const s = entry.slots[i]!;
        if (s >= 0) influences[s] = this.weights[i]!;
      }
    }
  }

  /** The pressed spot of a contact on this body, fixed to the bone of the capsule it presses (null when shallow). */
  private imprintOf(c: ResolvedContact, capsules: readonly Capsule[]): Imprint | null {
    if (c.depth < 0.003) return null;
    let best: { capsule: Capsule; center: Vec3; radius: number; depth: number } | null = null;
    for (const cap of capsules) {
      const hit = c.kind === 'plane' ? planeHit(c, cap) : sphereHit(c, cap);
      if (hit && (!best || hit.depth > best.depth)) best = { capsule: cap, ...hit };
    }
    if (!best) return null;
    const boneName = CAPSULE_BONE.get(best.capsule.id) ?? best.capsule.id;
    const bone = this.opts.skeleton.bones[this.names.indexOf(boneName)];
    if (!bone) return null;
    M.copy(bone.matrixWorld).invert();
    P.set(...best.center).applyMatrix4(M);
    return { key: `${c.source}|${best.capsule.id}`, bone: this.names.indexOf(boneName), local: [P.x, P.y, P.z], radius: best.radius, depth: Math.min(best.depth, c.depth) };
  }
}

/** Rotation of a bone relative to its rest pose (bone world × inverse bind), into `out`. */
function restRelative(skeleton: Skeleton, index: number, out: Quaternion): Quaternion {
  const bone = skeleton.bones[index];
  const inverse = skeleton.boneInverses[index];
  if (!bone || !inverse) return out.identity();
  M.multiplyMatrices(bone.matrixWorld, inverse).extractRotation(M);
  return out.setFromRotationMatrix(M);
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Where a capsule sinks into a plane: the middle of the sunken part of its axis, on the plane. */
function planeHit(c: ResolvedContact, cap: Capsule): { center: Vec3; radius: number; depth: number } | null {
  const sa = dot(sub(cap.a, c.point), c.normal) - cap.radius;
  const sb = dot(sub(cap.b, c.point), c.normal) - cap.radius;
  const depth = -Math.min(sa, sb);
  if (depth <= 0) return null;
  // Part of the axis below the surface (s < 0), linear along the segment.
  const t0 = sa < 0 ? 0 : sa / (sa - sb);
  const t1 = sb < 0 ? 1 : sa / (sa - sb);
  const tm = (t0 + t1) / 2;
  const axis: Vec3 = [cap.a[0] + (cap.b[0] - cap.a[0]) * tm, cap.a[1] + (cap.b[1] - cap.a[1]) * tm, cap.a[2] + (cap.b[2] - cap.a[2]) * tm];
  const s = dot(sub(axis, c.point), c.normal);
  const center: Vec3 = [axis[0] - c.normal[0] * s, axis[1] - c.normal[1] * s, axis[2] - c.normal[2] * s];
  const half = (Math.abs(t1 - t0) * Math.hypot(cap.b[0] - cap.a[0], cap.b[1] - cap.a[1], cap.b[2] - cap.a[2])) / 2;
  return { center, radius: half + Math.sqrt(2 * cap.radius * Math.min(depth, 0.03)) + 0.02, depth };
}

/** Where a sphere (a hand, another body part) presses a capsule: the capsule surface point toward its center. */
function sphereHit(c: ResolvedContact, cap: Capsule): { center: Vec3; radius: number; depth: number } | null {
  const ab = sub(cap.b, cap.a);
  const l2 = dot(ab, ab) || 1;
  const t = Math.min(1, Math.max(0, dot(sub(c.point, cap.a), ab) / l2));
  const q: Vec3 = [cap.a[0] + ab[0] * t, cap.a[1] + ab[1] * t, cap.a[2] + ab[2] * t];
  const d = sub(c.point, q);
  const len = Math.hypot(d[0], d[1], d[2]) || 1;
  const depth = c.radius + cap.radius - len;
  if (depth <= 0) return null;
  const center: Vec3 = [q[0] + (d[0] / len) * cap.radius, q[1] + (d[1] / len) * cap.radius, q[2] + (d[2] / len) * cap.radius];
  return { center, radius: Math.sqrt(2 * Math.min(c.radius, cap.radius) * Math.min(depth, 0.03)) + 0.015, depth };
}
