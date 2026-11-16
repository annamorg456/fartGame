// Soft tissue of one character (FLESH1, SPEC §39.2): region weights on its body and garment geometries, the shader
// patch on their materials, the secondary-motion offsets sampled from the pose at fixed scene times, and the per-frame
// upload of offsets and contacts into the skeleton's bone texture (deform.ts). three.js only, no React.
//   soft.prepare(mesh, 'garment');     // attribute + material patch + shadow materials
//   soft.writeAnchors(record) / soft.sampleFrom(t, grid)  // PERF7: from the shared pose ring, before posing the frame
//   soft.write(candidates, capsules);  // after attachments placed the root, before rendering
// FLESH2 (SPEC §39.4): the living body (LivingBody.ts) rides along: soft.living.update(t, ctx) after posing; write()
// packs its flex and breathing amounts with FLESH1's data and feeds it the contacts for the pressure marks.
import {
  type BufferAttribute, type BufferGeometry, Float32BufferAttribute, type InterleavedBufferAttribute, type Material,
  Matrix3, Matrix4, type MeshStandardMaterial, type Object3D, type Skeleton, type SkinnedMesh, Vector3,
} from 'three';
import type { BodyAssetSource } from '../body/bodyAsset.ts';
import type { BodyMeta } from '../body/meta.ts';
import type { BodyParams, Sex } from '../body/params.ts';
import { garmentAttribute, GARMENT_GAP_REACH } from '../../interaction/contacts/garmentPush.ts';
import { hairSelfCapsules } from '../../interaction/contacts/hairPush.ts';
import { GARMENT_ATTRIBUTE, GARMENT_ATTRIBUTE_SIZE, packContactPush, patchHairPush } from '../materials/contactPush.ts';
import type { Capsule } from '../proxy/capsules.ts';
import { type ContactPrimitive, type ResolvedContact, selectContacts, SOFT_DEPTH } from './contacts.ts';
import type { BodyCorrectives } from './correctiveMorphs.ts';
import { clearSoftFrame, packSoftFrame, patchSoftTissue, SOFT_ATTRIBUTE, softShadowMaterials, softTail } from './deform.ts';
import { LivingBody } from './LivingBody.ts';
import { nearestIndices } from './livingRegions.ts';
import { computeRegionWeights, REGION_COUNT, regionAnchors, transferRegionWeights } from './regions.ts';
import { DEFAULT_SOFT_AMOUNT, dentScale, regionGains, SecondaryMotion } from './secondaryMotion.ts';
import type { GridChannel } from '../springs/poseRing.ts';

/** PERF7: floats per pose-ring record of the region anchors. */
export const SOFT_ANCHOR_FLOATS = REGION_COUNT * 3;

type Attribute = BufferAttribute | InterleavedBufferAttribute;

function readAttribute(attr: Attribute): Float32Array {
  const out = new Float32Array(attr.count * attr.itemSize);
  for (let i = 0; i < attr.count; i++) for (let c = 0; c < attr.itemSize; c++) out[i * attr.itemSize + c] = attr.getComponent(i, c);
  return out;
}

/** The body's region field per body geometry (shared by every character of that sex): garments copy from it. */
const bodyFields = new WeakMap<BufferGeometry, { positions: Float32Array; weights: Float32Array }>();

function bodyField(geometry: BufferGeometry, boneNames: readonly string[], meta: BodyMeta): { positions: Float32Array; weights: Float32Array } {
  let field = bodyFields.get(geometry);
  if (field) return field;
  const position = geometry.getAttribute('position');
  const skinIndex = geometry.getAttribute('skinIndex');
  const skinWeight = geometry.getAttribute('skinWeight');
  const positions = readAttribute(position);
  const weights = skinIndex && skinWeight
    ? computeRegionWeights({
      positions, skinIndex: readAttribute(skinIndex), skinWeight: readAttribute(skinWeight), boneNames,
      joints: meta.baseJoints, bust: meta.landmarks?.bust,
    })
    : new Float32Array(position.count * 4);
  field = { positions, weights };
  bodyFields.set(geometry, field);
  if (!geometry.getAttribute(SOFT_ATTRIBUTE)) geometry.setAttribute(SOFT_ATTRIBUTE, new Float32BufferAttribute(weights, 4));
  // CLIP2: the body is not a garment (gap 0: no push), set explicitly so the shared shaders never read a stale value.
  if (!geometry.getAttribute(GARMENT_ATTRIBUTE)) {
    geometry.setAttribute(GARMENT_ATTRIBUTE, new Float32BufferAttribute(new Float32Array(position.count * GARMENT_ATTRIBUTE_SIZE), GARMENT_ATTRIBUTE_SIZE));
  }
  return field;
}

const M = new Matrix4();
const ROOT_INV = new Matrix4();
const P = new Vector3();
const R3 = new Matrix3();
const V = new Vector3();

export interface SoftTissueOptions {
  skeleton: Skeleton;
  body: SkinnedMesh;
  root: Object3D;
  meta: BodyMeta;
  sex: Sex;
  /** FLESH2: the skin material (creases, pressure marks), the asset source (wrinkle map), a stable seed (breathing). */
  skin: MeshStandardMaterial;
  source: BodyAssetSource;
  seed: number;
  correctives: BodyCorrectives | null;
}

export class SoftTissue {
  /** FLESH2: DQS weights, correctives, flex, breathing, creases, pressure marks. */
  readonly living: LivingBody;
  private readonly motion = new SecondaryMotion();
  private readonly anchors: Array<{ bone: number; point: Vector3 }>;
  private readonly local = new Float32Array(REGION_COUNT * 3);
  private readonly world = new Float32Array(REGION_COUNT * 3);
  private body: Partial<BodyParams> = {};
  private amount = DEFAULT_SOFT_AMOUNT;
  private dent = 1;
  private revision = 0;
  private enabled = true;
  /** The contacts written last (QA, tests). */
  contacts: readonly ResolvedContact[] = [];
  /** CLIP2: loose-garment corrective weight (max of pose_sit / pose_lie) and the hair-only planes of this frame. */
  private loose = 0;
  private hairPlanes: readonly ContactPrimitive[] = [];

  constructor(private readonly opts: SoftTissueOptions) {
    const names = opts.skeleton.bones.map((b) => b.name);
    bodyField(opts.body.geometry, names, opts.meta);
    // Without the mesh the cheeks anchor sits just in front of the head joint (close enough: it follows the head).
    this.anchors = regionAnchors({ joints: opts.meta.baseJoints, bust: opts.meta.landmarks?.bust })
      .map((a) => ({ bone: Math.max(0, names.indexOf(a.bone)), point: new Vector3(...a.point) }));
    patchSoftTissue(opts.body.material as Material);
    for (const m of [opts.body.customDepthMaterial, opts.body.customDistanceMaterial]) if (m) patchSoftTissue(m);
    softTail(opts.skeleton);
    this.living = new LivingBody(opts);
  }

  /** Region weights, material patch and shadow materials for a garment or underlayer piece of this character. */
  prepare(mesh: SkinnedMesh): void {
    const geometry = mesh.geometry;
    if (!geometry.getAttribute(SOFT_ATTRIBUTE)) {
      const field = bodyField(this.opts.body.geometry, this.opts.skeleton.bones.map((b) => b.name), this.opts.meta);
      const positions = readAttribute(geometry.getAttribute('position'));
      geometry.setAttribute(SOFT_ATTRIBUTE, new Float32BufferAttribute(transferRegionWeights(field.positions, field.weights, positions), 4));
    }
    if (!geometry.getAttribute(GARMENT_ATTRIBUTE)) {
      // CLIP2: the rest gap to the body (pressed garments keep it above a contact) and the loose flag (pose correctives).
      const field = bodyField(this.opts.body.geometry, this.opts.skeleton.bones.map((b) => b.name), this.opts.meta);
      const near = nearestIndices(field.positions, readAttribute(geometry.getAttribute('position')), GARMENT_GAP_REACH);
      const dict = mesh.morphTargetDictionary ?? {};
      const loose = 'pose_sit' in dict || 'pose_lie' in dict;
      // QR9: z and w (cloth chains, wrinkle zone) are filled by ClothMotion for outfit garments; 0 = none.
      const pair = garmentAttribute(near.distance, loose);
      const wide = new Float32Array(near.distance.length * GARMENT_ATTRIBUTE_SIZE);
      for (let i = 0; i < near.distance.length; i++) {
        wide[i * GARMENT_ATTRIBUTE_SIZE] = pair[i * 2]!;
        wide[i * GARMENT_ATTRIBUTE_SIZE + 1] = pair[i * 2 + 1]!;
      }
      geometry.setAttribute(GARMENT_ATTRIBUTE, new Float32BufferAttribute(wide, GARMENT_ATTRIBUTE_SIZE));
    }
    this.living.prepare(mesh);
    this.patchMaterial(mesh);
  }

  /** CLIP2: the hair (or beard) mesh is pushed out of the own neck/chest/shoulders, the pillow and the contacts. */
  prepareHair(mesh: SkinnedMesh): void {
    patchHairPush(mesh.material as Material);
  }

  /** CLIP2: how far the loose-garment correctives are on (0–1): loose hems reach deeper onto seats and laps. */
  setLoose(weight: number): void {
    this.loose = Number.isFinite(weight) ? Math.min(1, Math.max(0, weight)) : 0;
  }

  /** CLIP2: hair-only planes (world) for this frame, e.g. the pillow under the head. */
  setHairPlanes(planes: readonly ContactPrimitive[]): void {
    this.hairPlanes = planes;
  }

  /** Garment looks swap materials: patch the new ones (idempotent, cheap). */
  patchMaterial(mesh: SkinnedMesh): void {
    patchSoftTissue(mesh.material as Material);
    const shadow = softShadowMaterials();
    if (!mesh.customDepthMaterial) mesh.customDepthMaterial = shadow.depth;
    if (!mesh.customDistanceMaterial) mesh.customDistanceMaterial = shadow.distance;
  }

  setBody(body: Partial<BodyParams>): void {
    this.body = body;
    this.dent = dentScale(body);
    this.motion.setGains(regionGains(body, this.opts.sex, this.amount));
    this.living.setBody(body);
    this.revision++;
  }

  /** Per-character Soft-tissue motion (0–1, keyframeable). */
  setAmount(amount: number): void {
    const a = Number.isFinite(amount) ? Math.min(1, Math.max(0, amount)) : DEFAULT_SOFT_AMOUNT;
    if (a === this.amount) return;
    this.amount = a;
    this.motion.setGains(regionGains(this.body, this.opts.sex, a));
  }

  /** QA: off draws the plain skinned body (no offsets, no dents). */
  setEnabled(on: boolean): void {
    this.enabled = on;
  }

  /** The posed motion can change (clip, timeline, body): the cached samples are dropped on the next sample(). */
  invalidate(): void {
    this.revision++;
    this.living.invalidate();
  }

  /** PERF7: bumped when the cached anchor samples are stale (body, clip or timeline changes). */
  get sampleRevision(): number {
    return this.revision;
  }

  /**
   * PERF7: the region anchors of the pose just set (root space; the caller updated the world matrices) into a
   * pose-ring record. The ring poses each grid time once for FLESH1 and HAIR1.
   */
  writeAnchors(out: Float32Array): void {
    this.anchorPoints(out);
  }

  /** Secondary-motion offsets at scene time t from the shared pose ring; false while the window waits (holds). */
  sampleFrom(t: number, grid: GridChannel): boolean {
    return this.motion.offsetsFrom(t, grid, this.local);
  }

  /** How far a seated character sinks into a rigid seat (the glutes compress instead, SPEC §8.3 as changed by FLESH1). */
  get seatSink(): number {
    return Math.min(0.025, Math.max(0.01, 0.015 * this.dent));
  }

  /**
   * Picks the contacts among `candidates` (world) against the posed capsules and uploads them with the region offsets
   * (rotated into world by the root) to the bone texture. Call after the root is placed, before rendering.
   */
  write(candidates: readonly ContactPrimitive[], capsules: readonly Capsule[]): void {
    const tail = softTail(this.opts.skeleton);
    if (!this.enabled) {
      clearSoftFrame(tail);
      this.contacts = [];
      return;
    }
    this.opts.root.updateWorldMatrix(true, false);
    R3.setFromMatrix4(this.opts.root.matrixWorld);
    for (let r = 0; r < REGION_COUNT; r++) {
      V.set(this.local[r * 3]!, this.local[r * 3 + 1]!, this.local[r * 3 + 2]!).applyMatrix3(R3);
      this.world[r * 3] = V.x;
      this.world[r * 3 + 1] = V.y;
      this.world[r * 3 + 2] = V.z;
    }
    this.contacts = selectContacts(candidates, capsules, SOFT_DEPTH * this.dent);
    packSoftFrame(tail, { offsets: this.world, contacts: this.contacts, dentScale: this.dent, living: this.living.frame });
    packContactPush(tail, { loose: this.loose, self: hairSelfCapsules(capsules), planes: this.hairPlanes });
    this.living.afterContacts(this.contacts, capsules);
  }

  /** Region anchor points of the current pose in the root's space (3 floats per region; world matrices current). */
  private anchorPoints(out: Float32Array): void {
    const { root, body, skeleton } = this.opts;
    ROOT_INV.copy(root.matrixWorld).invert();
    for (let r = 0; r < this.anchors.length; r++) {
      const a = this.anchors[r]!;
      const bone = skeleton.bones[a.bone];
      const inverse = skeleton.boneInverses[a.bone];
      if (!bone || !inverse) continue;
      // Posed point = body × bindInverse × bone × boneInverse × bind × rest point (the skinning of one vertex).
      M.multiplyMatrices(ROOT_INV, body.matrixWorld).multiply(body.bindMatrixInverse).multiply(bone.matrixWorld).multiply(inverse).multiply(body.bindMatrix);
      P.copy(a.point).applyMatrix4(M);
      out[r * 3] = P.x;
      out[r * 3 + 1] = P.y;
      out[r * 3 + 2] = P.z;
    }
  }
}
