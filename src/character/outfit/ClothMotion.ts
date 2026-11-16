// Clothing motion of one character (QR9, SPEC §43.9): the spring chains of every worn garment (clothChains.ts, from
// clothProfiles.ts), their spring lag sampled from the pose at fixed scene times (HAIR1's HairSprings on the shared
// pose ring, channel 2), and the per-frame solve (clothSolve.ts) against the own legs and hips and the contact
// primitives, with wind and fart gusts; the result goes to the garment shaders through the bone-texture tail
// (materials/clothShader.ts). Also the per-frame wrinkle amounts from FLESH2's joint measures. three.js only, no React.
//   cloth.prepare(mesh, assetId, category)   // a garment joins: chains, attributes (cached per geometry)
//   cloth.sync(meshes)                       // the worn garments after an outfit swap
//   cloth.writeNodes(out) / cloth.sampleFrom(t, grid)  // springs from the shared pose ring
//   cloth.write(frame, angles)               // after soft.write() (it clears the tail), before rendering
import { type BufferGeometry, Float32BufferAttribute, Matrix3, Matrix4, type Object3D, type Skeleton, type SkinnedMesh, Vector3 } from 'three';
import type { WindSource } from '../hair/wind.ts';
import { windAt, windFlutter } from '../hair/wind.ts';
import { type HairObstacle, solveChainInto } from '../hair/collide.ts';
import { HairSprings, type SpringDyn } from '../hair/springs.ts';
import { readArray } from '../hair/hairGeometry.ts';
import { length, sub, type Vec3 } from '../hair/vec.ts';
import { WRINKLE_ATTRIBUTE } from '../materials/clothShader.ts';
import { bakeFoldField, type FoldSpec, foldSpec } from '../materials/foldMaps.ts';
import { GARMENT_ATTRIBUTE } from '../materials/contactPush.ts';
import type { Capsule } from '../proxy/capsules.ts';
import type { ContactPrimitive } from '../softTissue/contacts.ts';
import type { JointAngles } from '../softTissue/flex.ts';
import { softTail } from '../softTissue/deform.ts';
import { CLOTH_BASE, CLOTH_CHAIN_BASE, CLOTH_CHAIN_TEXELS, CLOTH_MAGIC, CLOTH_TEXELS, CLOTH_WRINKLE_BASE } from '../softTissue/tailLayout.ts';
import type { GridChannel } from '../springs/poseRing.ts';
import { buildClothRig, CLOTH_BONES, CLOTH_NODES, type ClothChainRest, type GarmentClothRig, packChains } from './clothChains.ts';
import { type ClothProfile, clothBlock, clothProfile, profileMoves } from './clothProfiles.ts';
import { chainBones, chainTargets, clothFlex } from './clothSolve.ts';
import { clampClothMotion, DEFAULT_CLOTH_MOTION } from './clothMotionAmount.ts';
import { restGaps } from './hemDistance.ts';
import { garmentWrinkleZones, packZone, unpackZone, WRINKLE_SLOTS, wrinkleAmounts } from './wrinkles.ts';

/** Tip travel (× chain length) per unit of wind strength. Gusts arrive already scaled (clothSolve.ts CLOTH_GUST). */
const K_WIND = 0.1;
/** Largest wind/gust push (× chain length at the tip): a strong gust lifts a hem by about 35°, never flips it over. */
const MAX_BLOW = 0.6;
/** Nodes stay this far outside the legs and the contacts (m). */
const CLOTH_MARGIN = 0.008;

export interface ClothFrame {
  t: number;
  wind: readonly WindSource[];
  /** Fart gusts at this character's garments (world), summed over the events. */
  gust: Vec3;
  /** The character's own posed proxy capsules (world). */
  capsules: readonly Capsule[];
  /** Contact primitives (FLESH1's selection), world. */
  contacts: readonly ContactPrimitive[];
}

interface SkinnedPoint {
  rest: Vector3;
  bones: number[];
  weights: number[];
}

interface ChainRig {
  global: number;
  rest: ClothChainRest;
  /** Drive bone index (−1 = the root node's own skinning). */
  drive: number;
  points: SkinnedPoint[];
  elevations: number[];
}

interface GarmentRig {
  mesh: SkinnedMesh;
  profile: ClothProfile;
  chains: ChainRig[];
}

/** Per shared geometry: the chains (bind space) and whether its attributes were written. */
const geometryRigs = new WeakMap<BufferGeometry, GarmentClothRig>();
/** Per shared geometry: its wrinkle zones (wrinkles.ts). */
const geometryZones = new WeakMap<BufferGeometry, ReturnType<typeof garmentWrinkleZones>>();

/** CLOTH3: what the static fold bake needs beyond the geometry (foldMaps.ts). */
export interface FoldContext {
  category?: string;
  female: boolean;
  /** The body's bind-space positions (the rest gap = the fabric's slack), or null. */
  body: Float32Array | null;
}

/**
 * The wrinkle zones of a garment geometry (cached) and its `_wrinkle` shading attribute (vec4: QR9's axial and around,
 * CLOTH3's fold phase and weight). OutfitSlots calls this before SMOOTH1 builds the smooth levels, so the attribute is
 * interpolated onto them like every other one. Without a fold context (a garment that skipped the hook) no folds.
 */
export function wrinkleZonesOf(mesh: SkinnedMesh, profile: ClothProfile, joints: Readonly<Record<string, [number, number, number]>>,
  bindPositions?: Float32Array, folds?: { spec: FoldSpec; context: FoldContext }): ReturnType<typeof garmentWrinkleZones> {
  const geometry = mesh.geometry;
  let zones = geometryZones.get(geometry);
  let positions = bindPositions;
  if (!zones) {
    positions ??= readArray(mesh, 'position', true) ?? new Float32Array(0);
    zones = garmentWrinkleZones(positions, joints, profile.wrinkles);
    geometryZones.set(geometry, zones);
  }
  if (!geometry.getAttribute(WRINKLE_ATTRIBUTE)) {
    const count = zones.zone.length;
    const data = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      data[i * 4] = zones.shading[i * 2]!;
      data[i * 4 + 1] = zones.shading[i * 2 + 1]!;
    }
    if (folds && folds.spec.sources.length) {
      positions ??= readArray(mesh, 'position', true) ?? new Float32Array(0);
      const gaps = folds.context.body ? restGaps(positions, folds.context.body) : null;
      const field = bakeFoldField({ positions, joints, gaps, spec: folds.spec, female: folds.context.female });
      for (let i = 0; i < count; i++) {
        data[i * 4 + 2] = field.phase[i]!;
        data[i * 4 + 3] = field.weight[i]!;
      }
    }
    geometry.setAttribute(WRINKLE_ATTRIBUTE, new Float32BufferAttribute(data, 4));
  }
  return zones;
}

/**
 * OutfitSlots hook (before the smooth levels are built): the wrinkle and fold shading attribute of a garment `assetId`.
 */
export function annotateGarment(mesh: SkinnedMesh, assetId: string, joints: Readonly<Record<string, [number, number, number]>>,
  context?: FoldContext): void {
  wrinkleZonesOf(mesh, clothProfile(assetId), joints, undefined,
    context ? { spec: foldSpec(assetId, context.category), context } : undefined);
}

const ARM_BONE = /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/;

const M = new Matrix4();
const ACC = new Matrix4();
const ROOT_INV = new Matrix4();
const P = new Vector3();
const R3 = new Matrix3();
const V = new Vector3();

export class ClothMotion {
  private readonly springs = new HairSprings();
  private garments: GarmentRig[] = [];
  /** Chains of every worn garment, ordered by global index (the spring node order). */
  private chains: Array<{ garment: GarmentRig; chain: ChainRig }> = [];
  private amount = DEFAULT_CLOTH_MOTION;
  private enabled = true;
  private loose = 0;
  private revision = 0;
  private offsets = new Float32Array(0);
  private readonly block = new Float32Array(CLOTH_TEXELS * 4);
  private readonly amounts = new Float32Array(WRINKLE_SLOTS);

  constructor(private readonly opts: { skeleton: Skeleton; root: Object3D; joints: Readonly<Record<string, [number, number, number]>> }) {}

  /** A garment mesh joins the character: chains and the per-vertex attributes (once per shared geometry). */
  prepare(mesh: SkinnedMesh, assetId: string, category: string | undefined): void {
    const geometry = mesh.geometry;
    const profile = clothProfile(assetId);
    const block = clothBlock(category);
    let rig = geometryRigs.get(geometry);
    if (!rig) {
      rig = this.annotate(mesh, profile, block);
      geometryRigs.set(geometry, rig);
    }
    if (!block || !rig.chains.length || !profileMoves(profile)) return;
    const skinIndex = readArray(mesh, 'skinIndex');
    const skinWeight = readArray(mesh, 'skinWeight');
    const names = this.opts.skeleton.bones.map((b) => b.name);
    const skinned = (rest: Vec3, vertex: number): SkinnedPoint => ({
      rest: new Vector3(...rest),
      bones: skinIndex ? Array.from(skinIndex.subarray(vertex * 4, vertex * 4 + 4)) : [0],
      weights: skinWeight ? Array.from(skinWeight.subarray(vertex * 4, vertex * 4 + 4)) : [1],
    });
    const chains = rig.chains.map((rest, i): ChainRig => ({
      global: block.base + i,
      rest,
      drive: rest.kind === 'dangle' || profile.drive === 'root' ? -1 : Math.max(0, names.indexOf(profile.drive)),
      points: rest.nodes.map((n, k) => skinned(n, rest.anchors[k] ?? 0)),
      elevations: rest.nodes.slice(1).map((n, k) => {
        const d = sub(n, rest.nodes[k]!);
        const l = length(d);
        return l > 1e-6 ? Math.asin(Math.max(-1, Math.min(1, d[1] / l))) : -Math.PI / 2;
      }),
    }));
    this.garments = this.garments.filter((g) => g.mesh !== mesh);
    this.garments.push({ mesh, profile, chains });
    this.rebuild();
  }

  /** The worn garment meshes now (others are dropped). */
  sync(meshes: readonly SkinnedMesh[]): void {
    const keep = this.garments.filter((g) => meshes.includes(g.mesh));
    if (keep.length === this.garments.length) return;
    this.garments = keep;
    this.rebuild();
  }

  /** Clothing motion (0 = garments as skinned, 1 = natural, up to 2; keyframeable). */
  setAmount(amount: number): void {
    const a = clampClothMotion(amount);
    if (a === this.amount) return;
    this.amount = a;
    this.springs.setGains(this.dynamics().map((d) => d.gain));
  }

  /** Loose-garment corrective weight (max of pose_sit / pose_lie): the chains follow the correctives instead. */
  setLoose(weight: number): void {
    this.loose = Number.isFinite(weight) ? Math.min(1, Math.max(0, weight)) : 0;
  }

  /** QA A/B: off draws the garments as skinned (no motion, no wrinkles). */
  setEnabled(on: boolean): void {
    this.enabled = on;
  }

  invalidate(): void {
    this.revision++;
  }

  get chainCount(): number {
    return this.chains.length;
  }

  /** Floats per pose-ring record (0 without chains). */
  get nodeFloats(): number {
    return this.chains.length * CLOTH_NODES * 3;
  }

  get sampleRevision(): number {
    return this.revision;
  }

  /** The hung nodes of the pose just set (root space; world matrices current) into a pose-ring record. */
  writeNodes(out: Float32Array): void {
    if (out.length !== this.nodeFloats) return;
    ROOT_INV.copy(this.opts.root.matrixWorld).invert();
    let o = 0;
    for (const { garment, chain } of this.chains) {
      for (let k = 0; k < CLOTH_NODES; k++) {
        this.hung(garment.mesh, chain, k, P).applyMatrix4(ROOT_INV);
        out[o++] = P.x;
        out[o++] = P.y;
        out[o++] = P.z;
      }
    }
  }

  /** Spring offsets at scene time t from the shared pose ring; false while the window waits for samples (holds). */
  sampleFrom(t: number, grid: GridChannel): boolean {
    if (!this.chains.length || this.amount <= 0 || !this.enabled) return true;
    if (this.offsets.length !== this.nodeFloats) this.offsets = new Float32Array(this.nodeFloats);
    return this.springs.offsetsFrom(t, grid, this.offsets);
  }

  /** Solves this frame and writes the CLOTH block of the tail. After SoftTissue.write (which clears the tail). */
  write(frame: ClothFrame, angles: JointAngles | null): void {
    const tail = softTail(this.opts.skeleton);
    const block = this.block;
    block.fill(0);
    const on = this.enabled && this.amount > 0;
    if (on && angles) wrinkleAmounts(angles, Math.min(1.5, this.amount), this.amounts);
    else this.amounts.fill(0);
    const moving = on && this.chains.length > 0;
    block.set([CLOTH_MAGIC, moving ? 1 : 0, this.chains.length, 0], 0);
    block.set(this.amounts, (CLOTH_WRINKLE_BASE - CLOTH_BASE) * 4);
    if (moving) this.solve(frame, block);
    tail.set(block, CLOTH_BASE * 4);
  }

  private solve(frame: ClothFrame, block: Float32Array): void {
    const root = this.opts.root;
    R3.setFromMatrix4(root.matrixWorld);
    const physical = Math.min(1.5, this.amount);
    const rigid = new Float64Array(CLOTH_NODES * 3);
    const aims = new Float64Array(CLOTH_NODES * 3);
    const solved = new Float64Array(CLOTH_NODES * 3);
    const byId = new Map(frame.capsules.map((c) => [c.id, c]));
    const contacts: HairObstacle[] = frame.contacts.map((c) => (c.kind === 'plane'
      ? { kind: 'plane', point: c.point, normal: c.normal, extent: c.extent }
      : { kind: 'sphere', center: c.point, radius: c.radius, own: false }));
    let node = 0;
    for (const { garment, chain } of this.chains) {
      const { profile } = garment;
      const skinned: Vec3[] = [];
      const hung: Vec3[] = [];
      const lag: Vec3[] = [];
      for (let k = 0; k < CLOTH_NODES; k++) {
        this.skinned(garment.mesh, chain.points[k]!, P);
        skinned.push([P.x, P.y, P.z]);
        this.hung(garment.mesh, chain, k, P);
        hung.push([P.x, P.y, P.z]);
        const i = (node + k) * 3;
        V.set(this.offsets[i] ?? 0, this.offsets[i + 1] ?? 0, this.offsets[i + 2] ?? 0).applyMatrix3(R3);
        lag.push([V.x, V.y, V.z]);
      }
      node += CLOTH_NODES;
      const phase = chain.global * 0.37;
      const mid = hung[2]!;
      const wind = windAt(frame.wind, mid, frame.t, phase);
      const flutter = windFlutter(wind, frame.t, phase);
      const k = profile.wind * physical;
      const blow: Vec3 = [
        ((wind[0] + flutter[0]) * K_WIND + frame.gust[0]) * k,
        ((wind[1] + flutter[1]) * K_WIND + frame.gust[1]) * k,
        ((wind[2] + flutter[2]) * K_WIND + frame.gust[2]) * k,
      ];
      const b = Math.hypot(blow[0], blow[1], blow[2]);
      if (b > MAX_BLOW) for (let e = 0; e < 3; e++) blow[e]! *= MAX_BLOW / b;
      const follow = Math.max(profile.follow, this.loose);
      const targets = chainTargets({ skinned, hung, lag, elevations: chain.elevations }, { follow, gravity: profile.gravity, blow });
      for (let j = 0; j < CLOTH_NODES; j++) {
        for (let e = 0; e < 3; e++) {
          rigid[j * 3 + e] = skinned[j]![e]!;
          aims[j * 3 + e] = targets[j]![e]!;
        }
      }
      const obstacles: HairObstacle[] = [];
      for (const id of profile.collide) {
        const c = byId.get(id);
        if (c) obstacles.push({ kind: 'capsule', a: c.a, b: c.b, radius: c.radius, own: true });
      }
      for (const c of contacts) obstacles.push(c);
      solveChainInto(rigid, aims, CLOTH_NODES, obstacles, solved, CLOTH_MARGIN);
      const out: Vec3[] = Array.from({ length: CLOTH_NODES }, (_, j) => [solved[j * 3]!, solved[j * 3 + 1]!, solved[j * 3 + 2]!]);
      const bones = chainBones(skinned, out);
      const base = (CLOTH_CHAIN_BASE - CLOTH_BASE + chain.global * CLOTH_CHAIN_TEXELS) * 4;
      for (let b = 0; b < CLOTH_BONES; b++) {
        block.set(bones[b]!.q, base + b * 4);
        block.set([...bones[b]!.t, 0], base + (CLOTH_BONES + b) * 4);
      }
      block.set([chain.rest.rootY, chain.rest.span, chain.rest.rootFade, 1], base + 6 * 4);
    }
  }

  /** Per-vertex attributes of a new garment geometry: chain links (ssGarment.z), wrinkle zones (.w), `_wrinkle`. */
  private annotate(mesh: SkinnedMesh, profile: ClothProfile, block: { base: number; size: number } | null): GarmentClothRig {
    const geometry = mesh.geometry;
    const positions = readArray(mesh, 'position', true) ?? new Float32Array(0);
    const count = positions.length / 3;
    const zones = wrinkleZonesOf(mesh, profile, this.opts.joints, positions);
    const names = this.opts.skeleton.bones.map((b) => b.name);
    const skinIndex = readArray(mesh, 'skinIndex');
    const skinWeight = readArray(mesh, 'skinWeight');
    const armWeight = new Float32Array(count);
    if (skinIndex && skinWeight) {
      for (let i = 0; i < count; i++) {
        for (let c = 0; c < 4; c++) if (ARM_BONE.test(names[skinIndex[i * 4 + c]!] ?? '')) armWeight[i]! += skinWeight[i * 4 + c]!;
      }
    }
    const index = geometry.getIndex();
    const rig = block && profileMoves(profile)
      ? buildClothRig({
        positions, index: index ? index.array : null, zone: readArray(mesh, '_zone'), armWeight, joints: this.opts.joints, profile,
        maxChains: block.size,
      })
      : { chains: [], links: new Float32Array(count * 3).fill(-1) };
    const attr = geometry.getAttribute(GARMENT_ATTRIBUTE);
    if (attr && attr.itemSize >= 4) {
      for (let i = 0; i < count; i++) {
        const a = rig.links[i * 3]!;
        const b = rig.links[i * 3 + 1]!;
        const base = block?.base ?? 0;
        attr.setZ(i, a >= 0 || b >= 0 ? packChains(a >= 0 ? base + a : -1, b >= 0 ? base + b : -1, rig.links[i * 3 + 2]!) : 0);
        const z = unpackZone(zones.zone[i]!);
        attr.setW(i, packZone(z.zone, z.weight));
      }
      attr.needsUpdate = true;
    }
    return rig;
  }

  private rebuild(): void {
    this.chains = this.garments
      .flatMap((garment) => garment.chains.map((chain) => ({ garment, chain })))
      .sort((a, b) => a.chain.global - b.chain.global);
    this.offsets = new Float32Array(this.nodeFloats);
    this.springs.configure(this.dynamics());
    this.revision++;
  }

  private dynamics(): SpringDyn[] {
    return this.chains.flatMap(({ garment, chain }) => chain.rest.nodes.map((_, k) => {
      const p = garment.profile;
      const s = k / CLOTH_BONES;
      const arc = (chain.rest.span * k) / CLOTH_BONES;
      return { freq: p.stiffness * (1 + (p.tipRatio - 1) * s), damping: p.damping, gain: p.gain * this.amount * clothFlex(k), max: 0.01 + 0.45 * arc };
    }));
  }

  /** Skinned point (world): the rest point skinned with the anchor vertex's weights. */
  private skinned(mesh: SkinnedMesh, pt: SkinnedPoint, out: Vector3): Vector3 {
    const { skeleton } = this.opts;
    ACC.set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
    let total = 0;
    pt.weights.forEach((w, j) => {
      const b = pt.bones[j] ?? 0;
      const bone = skeleton.bones[b];
      const inverse = skeleton.boneInverses[b];
      if (!bone || !inverse || w <= 0) return;
      M.multiplyMatrices(bone.matrixWorld, inverse);
      for (let e = 0; e < 16; e++) ACC.elements[e]! += M.elements[e]! * w;
      total += w;
    });
    if (total <= 0) return out.copy(pt.rest).applyMatrix4(mesh.matrixWorld);
    M.multiplyMatrices(mesh.matrixWorld, mesh.bindMatrixInverse).multiply(ACC);
    return out.copy(pt.rest).applyMatrix4(M);
  }

  /** Hung node k (world): the rest node carried by the drive bone, or by the chain root's own skinning. */
  private hung(mesh: SkinnedMesh, chain: ChainRig, k: number, out: Vector3): Vector3 {
    const { skeleton } = this.opts;
    if (chain.drive < 0) {
      // The root's skinning matrix, applied to every rest node.
      const root = chain.points[0]!;
      this.skinned(mesh, { ...root, rest: chain.points[k]!.rest }, out);
      return out;
    }
    const bone = skeleton.bones[chain.drive];
    const inverse = skeleton.boneInverses[chain.drive];
    if (!bone || !inverse) return this.skinned(mesh, chain.points[k]!, out);
    M.multiplyMatrices(mesh.matrixWorld, mesh.bindMatrixInverse).multiply(ACC.multiplyMatrices(bone.matrixWorld, inverse));
    return out.copy(chain.points[k]!.rest).applyMatrix4(M);
  }
}
